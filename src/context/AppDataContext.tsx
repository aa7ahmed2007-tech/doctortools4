import React, { createContext, useContext, useState, ReactNode, useMemo, useEffect, useCallback, useRef } from 'react';
import { db, auth } from '../lib/firebase';
import { collection, doc, onSnapshot, setDoc, updateDoc, deleteDoc, writeBatch, getDocs, getDoc, query, where, increment, type WriteBatch } from 'firebase/firestore';
import { buildFullSystemBackup, isValidFirestoreId, type FullSystemBackup, type BackupSummary } from '../utils/backup';
import { getRecordTimestamp, parseFlexibleDate } from '../utils/dateTime';
import { useAuth, SHARED_STORE_ID, DEFAULT_STORE_ACCESS_CODE } from './AuthContext';

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

// Ensure no stale quota lockout key is present
try {
  localStorage.removeItem('firestore_quota_exhausted_until');
} catch {}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
}

type SyncCollectionKey =
  | 'categories'
  | 'inventory'
  | 'customers'
  | 'suppliers'
  | 'invoices'
  | 'purchases'
  | 'notifications';

const EMPTY_SYNC_TRACKER = (): Record<SyncCollectionKey, string[]> => ({
  categories: [],
  inventory: [],
  customers: [],
  suppliers: [],
  invoices: [],
  purchases: [],
  notifications: [],
});

const getSyncTrackerKey = (prefix: string, workspaceId: string) => `${prefix}_${workspaceId}`;

const readSyncTracker = (prefix: string, workspaceId: string): Record<SyncCollectionKey, string[]> => {
  const base = EMPTY_SYNC_TRACKER();
  try {
    const raw = localStorage.getItem(getSyncTrackerKey(prefix, workspaceId));
    if (!raw) return base;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      (Object.keys(base) as SyncCollectionKey[]).forEach((k) => {
        if (Array.isArray(parsed[k])) {
          base[k] = Array.from(new Set(parsed[k].filter((v: unknown) => typeof v === 'string' && v.length > 0)));
        }
      });
    }
  } catch {}
  return base;
};

const writeSyncTracker = (prefix: string, workspaceId: string, map: Record<SyncCollectionKey, string[]>) => {
  try {
    localStorage.setItem(getSyncTrackerKey(prefix, workspaceId), JSON.stringify(map));
  } catch {}
};

const getPendingDeletesMap = (workspaceId: string) =>
  readSyncTracker('doctor_tools_pending_deletes_v1', workspaceId);

const markPendingDelete = (workspaceId: string | null, col: SyncCollectionKey, id: string) => {
  if (!workspaceId || !id) return;
  const map = getPendingDeletesMap(workspaceId);
  if (!map[col].includes(id)) {
    map[col].push(id);
    writeSyncTracker('doctor_tools_pending_deletes_v1', workspaceId, map);
  }
};

const clearPendingDelete = (workspaceId: string | null, col: SyncCollectionKey, id: string) => {
  if (!workspaceId || !id) return;
  const map = getPendingDeletesMap(workspaceId);
  if (map[col].includes(id)) {
    map[col] = map[col].filter((x) => x !== id);
    writeSyncTracker('doctor_tools_pending_deletes_v1', workspaceId, map);
  }
};

const getDirtyWritesMap = (workspaceId: string) =>
  readSyncTracker('doctor_tools_dirty_writes_v1', workspaceId);

const markDirtyWrite = (workspaceId: string | null, col: SyncCollectionKey, id: string) => {
  if (!workspaceId || !id) return;
  const map = getDirtyWritesMap(workspaceId);
  if (!map[col].includes(id)) {
    map[col].push(id);
    writeSyncTracker('doctor_tools_dirty_writes_v1', workspaceId, map);
  }
};

const clearDirtyWrite = (workspaceId: string | null, col: SyncCollectionKey, id: string) => {
  if (!workspaceId || !id) return;
  const map = getDirtyWritesMap(workspaceId);
  if (map[col].includes(id)) {
    map[col] = map[col].filter((x) => x !== id);
    writeSyncTracker('doctor_tools_dirty_writes_v1', workspaceId, map);
  }
};

const clearAllSyncTrackers = (workspaceId: string | null) => {
  if (!workspaceId) return;
  writeSyncTracker('doctor_tools_pending_deletes_v1', workspaceId, EMPTY_SYNC_TRACKER());
  writeSyncTracker('doctor_tools_dirty_writes_v1', workspaceId, EMPTY_SYNC_TRACKER());
};

const isQuotaError = (err: unknown): boolean => {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return msg.includes('quota') || msg.includes('resource-exhausted');
};

const commitOpsInChunks = async (ops: Array<(batch: WriteBatch) => void>) => {
  const CHUNK_SIZE = 400;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const slice = ops.slice(i, i + CHUNK_SIZE);
    try {
      const batch = writeBatch(db);
      slice.forEach((fn) => fn(batch));
      await batch.commit();
    } catch (batchErr) {
      if (isQuotaError(batchErr) || slice.length <= 1) {
        throw batchErr;
      }
      // Fallback: isolate any single malformed legacy doc so it never blocks valid writes/deletes
      let lastIndividualErr: unknown = null;
      let succeededCount = 0;
      for (const fn of slice) {
        try {
          const singleBatch = writeBatch(db);
          fn(singleBatch);
          await singleBatch.commit();
          succeededCount++;
        } catch (singleErr) {
          lastIndividualErr = singleErr;
          handleFirestoreError(singleErr, OperationType.WRITE, 'batch-item-fallback');
          if (isQuotaError(singleErr)) throw singleErr;
        }
      }
      if (succeededCount === 0 && lastIndividualErr) {
        throw lastIndividualErr;
      }
    }
  }
};

const loadStorage = <T,>(key: string, fallback: T): T => {
  try {
    const item = localStorage.getItem(key);
    return item ? JSON.parse(item) : fallback;
  } catch {
    return fallback;
  }
};

const buildUserSubcollectionQuery = (
  workspaceId: string,
  subcollectionName: string,
  isSharedStoreAdmin: boolean
) => {
  const colRef = collection(db, 'users', workspaceId, subcollectionName);
  if (isSharedStoreAdmin && workspaceId === SHARED_STORE_ID) {
    return colRef;
  }
  return query(colRef, where('ownerId', '==', workspaceId));
};

function mergeByIdNewest<T extends { id: string; updatedAt?: number }>(
  primary: T[],
  secondary: T[]
): T[] {
  const map = new Map<string, T>();
  secondary.forEach((item) => {
    if (item && typeof item.id === 'string' && item.id) {
      map.set(item.id, item);
    }
  });
  primary.forEach((item) => {
    if (item && typeof item.id === 'string' && item.id) {
      const existing = map.get(item.id);
      if (!existing || (item.updatedAt || 0) >= (existing.updatedAt || 0)) {
        map.set(item.id, item);
      }
    }
  });
  return Array.from(map.values());
}

function mergeLocalSources<T extends { id: string; updatedAt?: number }>(
  stateList: T[],
  storageKey: string
): T[] {
  const storedList = loadStorage<T[]>(storageKey, []);
  return mergeByIdNewest(stateList, storedList);
}

const saveStorageDebounced = (() => {
  const timers: Record<string, ReturnType<typeof setTimeout>> = {};
  return <T,>(key: string, data: T, delay = 600) => {
    if (timers[key]) {
      clearTimeout(timers[key]);
      delete timers[key];
    }
    if (delay <= 0) {
      try {
        localStorage.setItem(key, JSON.stringify(data));
      } catch (e) {
        console.warn('LocalStorage save failed:', e);
      }
      return;
    }
    timers[key] = setTimeout(() => {
      delete timers[key];
      try {
        localStorage.setItem(key, JSON.stringify(data));
      } catch (e) {
        console.warn('LocalStorage save failed:', e);
      }
    }, Math.max(delay, 300));
  };
})();

const makeLocalDocId = (prefix: string) =>
  `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

const clampString = (val: unknown, maxLen: number, fallback = ''): string => {
  const str = typeof val === 'string' ? val : fallback;
  return str.length > maxLen ? str.slice(0, maxLen) : str;
};

const clampNonEmptyString = (val: unknown, maxLen: number, fallback: string): string => {
  const str = typeof val === 'string' && val.trim().length > 0 ? val : fallback;
  return str.length > maxLen ? str.slice(0, maxLen) : str;
};

const safeNum = (val: unknown, fallback = 0): number => {
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : fallback;
};

const roundMoney = (val: number): number => {
  if (!Number.isFinite(val)) return 0;
  const rounded = Math.round((val + Number.EPSILON) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
};

const getNextSequentialNumber = (prefix: string, existingValues: Array<string | undefined>, base = 1000): string => {
  const prefixUpper = `${prefix.toUpperCase()}-`;
  let maxNum = base;
  for (const raw of existingValues) {
    if (!raw) continue;
    const upper = String(raw).trim().toUpperCase();
    if (upper.startsWith(prefixUpper)) {
      const parsed = parseInt(upper.slice(prefixUpper.length), 10);
      if (Number.isFinite(parsed) && parsed > maxNum) {
        maxNum = parsed;
      }
    }
  }
  return `${prefix}-${maxNum + 1}`;
};

const safeTimestamp = (val: unknown, fallback: number): number => {
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

const sanitizeInventoryPayload = (uid: string, item: Partial<InventoryItem>, createdAt: number, updatedAt: number) => ({
  ownerId: uid,
  code: clampNonEmptyString(item.code, 100, 'ITEM'),
  name: clampNonEmptyString(item.name, 200, 'صنف'),
  brand: clampString(item.brand, 100, ''),
  compatibleCars: clampString(item.compatibleCars, 200, ''),
  category: clampNonEmptyString(item.category, 100, 'أخرى'),
  storageLocation: clampString(item.storageLocation, 100, ''),
  quantity: safeNum(item.quantity, 0),
  purchasePrice: safeNum(item.purchasePrice, 0),
  sellPrice: safeNum(item.sellPrice, 0),
  ...(typeof item.date === 'string' && item.date.trim().length > 0 ? { date: clampString(item.date.trim(), 50, '') } : {}),
  createdAt: safeTimestamp(createdAt, Date.now()),
  updatedAt: safeTimestamp(updatedAt, Date.now()),
});

const sanitizeCustomerPayload = (uid: string, customer: Partial<Customer>, serialNumber: string, createdAt: number, updatedAt: number) => ({
  ownerId: uid,
  serialNumber: clampNonEmptyString(serialNumber || customer.serialNumber, 50, 'CUST-1000'),
  name: clampNonEmptyString(customer.name, 100, 'عميل'),
  phone: clampString(customer.phone, 50, ''),
  balance: safeNum(customer.balance, 0),
  ...(typeof customer.date === 'string' && customer.date.trim().length > 0 ? { date: clampString(customer.date.trim(), 50, '') } : {}),
  createdAt: safeTimestamp(createdAt, Date.now()),
  updatedAt: safeTimestamp(updatedAt, Date.now()),
});

const sanitizeSupplierPayload = (uid: string, supplier: Partial<Supplier>, createdAt: number, updatedAt: number) => ({
  ownerId: uid,
  name: clampNonEmptyString(supplier.name, 100, 'مورد'),
  phone: clampString(supplier.phone, 50, ''),
  balance: safeNum(supplier.balance, 0),
  ...(typeof supplier.date === 'string' && supplier.date.trim().length > 0 ? { date: clampString(supplier.date.trim(), 50, '') } : {}),
  createdAt: safeTimestamp(createdAt, Date.now()),
  updatedAt: safeTimestamp(updatedAt, Date.now()),
});

const sanitizeInvoicePayload = (uid: string, invoice: Partial<Invoice>, invoiceNumber: string, createdAt: number, updatedAt: number) => {
  const payload: Record<string, unknown> = {
    ownerId: uid,
    invoiceNumber: clampNonEmptyString(invoiceNumber || invoice.invoiceNumber, 50, 'INV-1000'),
    date: clampNonEmptyString(invoice.date, 50, new Date().toISOString()),
    customerId: clampString(invoice.customerId, 128, ''),
    items: Array.isArray(invoice.items)
      ? invoice.items.slice(0, 500).map((it) => ({
          itemId: clampString(it.itemId, 128, ''),
          quantity: safeNum(it.quantity, 0),
          price: safeNum(it.price, 0),
        }))
      : [],
    total: safeNum(invoice.total, 0),
    paid: safeNum(invoice.paid, 0),
    createdAt: safeTimestamp(createdAt, Date.now()),
    updatedAt: safeTimestamp(updatedAt, Date.now()),
  };
  if (invoice.discountType === 'percentage' || invoice.discountType === 'fixed') {
    payload.discountType = invoice.discountType;
  }
  if (typeof invoice.discountValue === 'number' && Number.isFinite(invoice.discountValue)) {
    payload.discountValue = invoice.discountValue;
  }
  if (typeof invoice.isQuote === 'boolean') {
    payload.isQuote = invoice.isQuote;
  }
  if (invoice.isQuote === false) {
    payload.customCustomerName = null;
  } else if (typeof invoice.customCustomerName === 'string' && invoice.customCustomerName.length > 0) {
    payload.customCustomerName = clampString(invoice.customCustomerName, 200, '');
  }
  return payload;
};

const sanitizePurchasePayload = (uid: string, purchase: Partial<PurchaseOrder>, createdAt: number, updatedAt: number) => ({
  ownerId: uid,
  date: clampNonEmptyString(purchase.date, 50, new Date().toISOString()),
  supplierId: clampNonEmptyString(purchase.supplierId, 128, 'supplier'),
  items: Array.isArray(purchase.items)
    ? purchase.items.slice(0, 500).map((it) => ({
        itemId: clampString(it.itemId, 128, ''),
        quantity: safeNum(it.quantity, 0),
        price: safeNum(it.price, 0),
      }))
    : [],
  total: safeNum(purchase.total, 0),
  paid: safeNum(purchase.paid, 0),
  createdAt: safeTimestamp(createdAt, Date.now()),
  updatedAt: safeTimestamp(updatedAt, Date.now()),
});

const sanitizeProfilePayload = (uid: string, profile: Partial<BusinessProfile>, createdAt: number, updatedAt: number) => ({
  ownerId: uid,
  name: clampNonEmptyString(profile.name, 100, 'Doctor Tools'),
  phone: clampString(profile.phone, 50, ''),
  address: clampString(profile.address, 200, 'القاهرة، مصر'),
  description: clampString(profile.description, 500, 'نظام متكامل لإدارة قطع غيار السيارات والعدد والأدوات'),
  logo: typeof profile.logo === 'string' && profile.logo.length <= 900000 ? profile.logo : null,
  createdAt: safeTimestamp(createdAt, Date.now()),
  updatedAt: safeTimestamp(updatedAt, Date.now()),
});

const sanitizeNotificationPayload = (uid: string, notif: Partial<AppNotification>, createdAt: number, updatedAt: number) => ({
  ownerId: uid,
  message: clampNonEmptyString(notif.message, 500, 'إشعار'),
  date: clampNonEmptyString(notif.date, 50, new Date().toISOString()),
  read: Boolean(notif.read),
  createdAt: safeTimestamp(createdAt, Date.now()),
  updatedAt: safeTimestamp(updatedAt, Date.now()),
});

export type InventoryItem = {
  id: string;
  code: string;
  name: string;
  brand: string;
  compatibleCars: string;
  category: string;
  storageLocation: string;
  quantity: number;
  purchasePrice: number;
  sellPrice: number;
  date?: string;
  createdAt?: number;
  updatedAt?: number;
};

export type Customer = {
  id: string;
  serialNumber: string;
  name: string;
  phone: string;
  balance: number;
  date?: string;
  createdAt?: number;
  updatedAt?: number;
};

export type Supplier = {
  id: string;
  name: string;
  phone: string;
  balance: number;
  date?: string;
  createdAt?: number;
  updatedAt?: number;
};

export type TransactionItem = {
  itemId: string;
  quantity: number;
  price: number;
};

export type Invoice = {
  id: string;
  invoiceNumber: string;
  date: string;
  customerId: string;
  items: TransactionItem[];
  total: number;
  paid: number;
  discountType?: 'percentage' | 'fixed';
  discountValue?: number;
  createdAt?: number;
  updatedAt?: number;
  isQuote?: boolean;
  customCustomerName?: string;
};

export type PurchaseOrder = {
  id: string;
  date: string;
  supplierId: string;
  items: TransactionItem[];
  total: number;
  paid: number;
  createdAt?: number;
  updatedAt?: number;
};

export type AppNotification = {
  id: string;
  message: string;
  date: string;
  read: boolean;
  createdAt?: number;
  updatedAt?: number;
};

export type BusinessProfile = {
  name: string;
  phone: string;
  address: string;
  description?: string;
  logo: string | null;
  createdAt?: number;
  updatedAt?: number;
};

type Category = {
  id: string;
  name: string;
  createdAt?: number;
  updatedAt?: number;
};

export type CloudSyncStats = {
  inventory: number;
  categories: number;
  customers: number;
  suppliers: number;
  invoices: number;
  purchases: number;
  notifications: number;
  hasProfile: boolean;
  verifiedAt: Date;
};

export type SyncNowResult = {
  success: boolean;
  uploadedCount: number;
  stats: CloudSyncStats | null;
  error?: string;
};

export type StoreMemberRecord = {
  uid: string;
  email: string;
  displayName: string;
  role: 'admin' | 'member';
  createdAt?: number;
  updatedAt?: number;
};

type AppDataContextType = {
  inventory: InventoryItem[];
  categories: string[];
  customers: Customer[];
  suppliers: Supplier[];
  invoices: Invoice[];
  purchases: PurchaseOrder[];
  notifications: AppNotification[];
  businessProfile: BusinessProfile;
  syncStatus: 'synced' | 'syncing' | 'error';
  isLiveSyncActive: boolean;
  lastSyncTime: Date | null;
  lastSyncError: string | null;
  cloudStats: CloudSyncStats | null;
  syncNow: () => Promise<SyncNowResult>;
  storeAccessCode: string;
  storeMembers: StoreMemberRecord[];
  updateStoreAccessCode: (newCode: string) => Promise<{ success: boolean; error?: string }>;
  removeStoreMember: (memberUid: string) => Promise<{ success: boolean; error?: string }>;
  
  addInventoryItem: (item: Omit<InventoryItem, 'id'>) => Promise<string>;
  updateInventoryItem: (id: string, item: Omit<InventoryItem, 'id'>) => Promise<void>;
  deleteInventoryItem: (id: string) => Promise<void>;
  
  addCategory: (category: string) => Promise<void>;
  removeCategory: (category: string) => Promise<void>;
  
  addCustomer: (customer: Omit<Customer, 'id' | 'serialNumber'>) => Promise<string>;
  updateCustomer: (id: string, customer: Omit<Customer, 'id' | 'serialNumber'>) => Promise<void>;
  reconcileCustomerBalance: (id: string, newBalance: number) => Promise<void>;
  deleteCustomer: (id: string) => Promise<void>;
  addSupplier: (supplier: Omit<Supplier, 'id'>) => Promise<void>;
  updateSupplier: (id: string, supplier: Omit<Supplier, 'id'>) => Promise<void>;
  deleteSupplier: (id: string) => Promise<void>;
  
  createInvoice: (invoice: Omit<Invoice, 'id' | 'invoiceNumber'>) => Promise<void>;
  updateInvoice: (id: string, invoice: Omit<Invoice, 'id' | 'invoiceNumber'>) => Promise<void>;
  deleteInvoice: (id: string) => Promise<void>;
  
  createPurchase: (purchase: Omit<PurchaseOrder, 'id'>) => Promise<void>;
  recordCustomerPayment: (customerId: string, amount: number, customDate?: string) => Promise<string | undefined>;
  recordSupplierPayment: (supplierId: string, amount: number, customDate?: string) => Promise<void>;
  
  markAllNotificationsRead: () => Promise<void>;
  updateBusinessProfile: (profile: BusinessProfile) => Promise<void>;

  autoBackupEnabled: boolean;
  setAutoBackupEnabled: (enabled: boolean) => void;
  lastAutoBackupAt: string | null;
  triggerAutoBackupDownload: () => void;

  exportFullBackup: (options?: { includePassword?: boolean }) => FullSystemBackup;
  restoreFullBackup: (
    backup: FullSystemBackup,
    mode: 'replace' | 'merge',
    options?: { restorePassword?: boolean }
  ) => Promise<{
    success: boolean;
    cloudSynced: boolean;
    cloudError?: string;
    counts: BackupSummary;
  }>;
  resetAllSystemData: (options?: {
    resetCategories?: boolean;
    resetProfile?: boolean;
  }) => Promise<{
    success: boolean;
    cloudSynced: boolean;
    deletedCloudDocs: number;
    cloudError?: string;
  }>;
};

const AppDataContext = createContext<AppDataContextType | undefined>(undefined);

export function AppDataProvider({ children }: { children: ReactNode }) {
  const { firebaseUser, authReady, isStoreAdmin, hasStoreAccess } = useAuth();
  const personalUid = firebaseUser?.uid ?? null;
  const uid = hasStoreAccess ? SHARED_STORE_ID : null;
  const syncSessionKey = uid ? `${uid}:${personalUid || ''}` : null;
  const canUseCloud = authReady && hasStoreAccess && Boolean(uid);
  const [syncStatus, setSyncStatus] = useState<'synced' | 'syncing' | 'error'>('synced');
  const [lastSyncTime, setLastSyncTime] = useState<Date | null>(null);
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [cloudStats, setCloudStats] = useState<CloudSyncStats | null>(null);
  const cloudStatsRef = useRef<CloudSyncStats | null>(null);
  cloudStatsRef.current = cloudStats;
  const [storeAccessCode, setStoreAccessCode] = useState<string>(DEFAULT_STORE_ACCESS_CODE);
  const [storeMembers, setStoreMembers] = useState<StoreMemberRecord[]>([]);
  const [syncedSessionKey, setSyncedSessionKey] = useState<string | null>(null);
  const initialSyncedSessionRef = useRef<string | null>(null);
  const isRestoringRef = useRef(false);
  const isSyncingRef = useRef(false);
  const pendingDocWritesRef = useRef<Map<string, Promise<void>>>(new Map());

  const [autoBackupEnabled, setAutoBackupEnabledState] = useState<boolean>(() => {
    try {
      return localStorage.getItem('doctor_tools_auto_backup_enabled') !== 'false';
    } catch {
      return true;
    }
  });
  const [lastAutoBackupAt, setLastAutoBackupAt] = useState<string | null>(() => {
    try {
      return localStorage.getItem('doctor_tools_last_auto_backup_at');
    } catch {
      return null;
    }
  });

  const setAutoBackupEnabled = useCallback((enabled: boolean) => {
    setAutoBackupEnabledState(enabled);
    try {
      localStorage.setItem('doctor_tools_auto_backup_enabled', String(enabled));
    } catch {}
  }, []);

  const safeFirestoreOperation = useCallback(
    (operation: () => Promise<void>, path: string, opType: OperationType = OperationType.WRITE): Promise<void> => {
      return operation()
        .then(() => {
          setLastSyncError(null);
          setSyncStatus('synced');
          setLastSyncTime(new Date());
        })
        .catch((err) => {
          handleFirestoreError(err, opType, path);
          setSyncStatus('error');
          setLastSyncError(err instanceof Error ? err.message : 'تعذر حفظ التغييرات على السحابة حالياً');
        });
    },
    []
  );

  const isFirestoreNotFoundError = (err: unknown): boolean => {
    const code = String((err as { code?: string })?.code || '').toLowerCase();
    const msg = String((err as { message?: string })?.message || '').toLowerCase();
    return code.includes('not-found') || msg.includes('no document to update');
  };

  // Serialize cloud writes touching any shared document ID (e.g. customerId / supplierId / invoiceId)
  // so rapid consecutive mutations never race or overwrite each other out of order.
  const registerPendingWrite = useCallback((docIds: string[], task: () => Promise<void>): Promise<void> => {
    const uniqueIds = Array.from(new Set(docIds.filter(Boolean)));
    const prevDeps: Promise<void>[] = [];
    for (const docId of uniqueIds) {
      const prev = pendingDocWritesRef.current.get(docId);
      if (prev) prevDeps.push(prev);
    }
    const chained = (async () => {
      if (prevDeps.length > 0) {
        await Promise.allSettled(prevDeps);
      }
      await task();
    })();
    for (const docId of uniqueIds) {
      pendingDocWritesRef.current.set(docId, chained);
    }
    chained.finally(() => {
      for (const docId of uniqueIds) {
        if (pendingDocWritesRef.current.get(docId) === chained) {
          pendingDocWritesRef.current.delete(docId);
        }
      }
    });
    return chained;
  }, []);

  const repairedCust2621Ref = useRef<boolean>(false);

  const [categories, setCategories] = useState<string[]>(() => 
    loadStorage('doctor_tools_categories', ["فلاتر", "فرامل", "كهرباء", "زيوت", "إطارات", "عادم", "تعليق", "أخرى"])
  );
  
  const [categoriesDocs, setCategoriesDocs] = useState<Category[]>(() =>
    loadStorage('doctor_tools_categories_docs', [])
  );
  
  const [inventory, setInventory] = useState<InventoryItem[]>(() => {
    const list = loadStorage<InventoryItem[]>('doctor_tools_inventory', []);
    return [...list].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  });
  
  const [customers, setCustomers] = useState<Customer[]>(() => {
    const list = loadStorage<Customer[]>('doctor_tools_customers', []);
    return [...list].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  });
  
  const [suppliers, setSuppliers] = useState<Supplier[]>(() => {
    const list = loadStorage<Supplier[]>('doctor_tools_suppliers', []);
    return [...list].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  });
  
  const [invoices, setInvoices] = useState<Invoice[]>(() => {
    const list = loadStorage<Invoice[]>('doctor_tools_invoices', []);
    return [...list].sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));
  });
  
  const [purchases, setPurchases] = useState<PurchaseOrder[]>(() => {
    const list = loadStorage<PurchaseOrder[]>('doctor_tools_purchases', []);
    return [...list].sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));
  });
  
  const [notifications, setNotifications] = useState<AppNotification[]>(() =>
    loadStorage('doctor_tools_notifications', [])
  );
  
  const [businessProfile, setBusinessProfile] = useState<BusinessProfile>(() => {
    const stored = loadStorage<BusinessProfile>('doctor_tools_profile', {
      name: 'Doctor Tools',
      phone: '',
      address: 'القاهرة، مصر',
      description: 'نظام متكامل لإدارة قطع غيار السيارات والعدد والأدوات',
      logo: '/logo.png'
    });
    // Remove hardcoded placeholder phone if user hasn't set their own
    if (stored.phone === '01000000000') {
      stored.phone = '';
    }
    if (!stored.description || stored.description === 'نظام إدارة العيادات والمستلزمات الطبية المتكامل') {
      stored.description = 'نظام متكامل لإدارة قطع غيار السيارات والعدد والأدوات';
    }
    if (!stored.logo) {
      stored.logo = '/logo.png';
    }
    return stored;
  });

  // Sync to localStorage smoothly via debounced non-blocking batcher
  useEffect(() => { saveStorageDebounced('doctor_tools_inventory', inventory); }, [inventory]);
  useEffect(() => { saveStorageDebounced('doctor_tools_categories', categories); }, [categories]);
  useEffect(() => { saveStorageDebounced('doctor_tools_categories_docs', categoriesDocs); }, [categoriesDocs]);
  useEffect(() => { saveStorageDebounced('doctor_tools_customers', customers); }, [customers]);
  useEffect(() => { saveStorageDebounced('doctor_tools_suppliers', suppliers); }, [suppliers]);
  useEffect(() => { saveStorageDebounced('doctor_tools_invoices', invoices); }, [invoices]);
  useEffect(() => { saveStorageDebounced('doctor_tools_purchases', purchases); }, [purchases]);
  useEffect(() => { saveStorageDebounced('doctor_tools_notifications', notifications); }, [notifications]);
  useEffect(() => { saveStorageDebounced('doctor_tools_profile', businessProfile); }, [businessProfile]);

  // Keep a synchronous ref of latest in-memory state so reconciliation never misses unflushed edits
  const latestStateRef = useRef({
    inventory,
    customers,
    suppliers,
    invoices,
    purchases,
    categories,
    categoriesDocs,
    notifications,
    businessProfile,
  });
  latestStateRef.current = {
    inventory,
    customers,
    suppliers,
    invoices,
    purchases,
    categories,
    categoriesDocs,
    notifications,
    businessProfile,
  };

  // Comprehensive, race-safe bi-directional sync:
  // 1. Snapshots all local data upfront before any async call
  // 2. Pulls remote Firestore collections for the authenticated user
  // 3. Safely merges remote + local without ever overwriting real local data
  // 4. Uploads all missing or newer local records in chunked batches (preserving remote createdAt)
  // 5. Verifies cloud counts and only then enables live real-time onSnapshot listeners
  const syncNow = useCallback(async (): Promise<SyncNowResult> => {
    if (!canUseCloud || !uid) {
      return {
        success: false,
        uploadedCount: 0,
        stats: null,
        error: 'الوضع المحلي مفعل - سجل الدخول بحساب Google لتفعيل المزامنة السحابية',
      };
    }
    if (isRestoringRef.current || isSyncingRef.current) {
      return {
        success: false,
        uploadedCount: 0,
        stats: cloudStatsRef.current,
        error: 'عملية مزامنة أخرى قيد التنفيذ حالياً',
      };
    }

    isSyncingRef.current = true;
    setSyncStatus('syncing');
    setLastSyncError(null);

    try {
      const now = Date.now();
      const current = latestStateRef.current;

      // Snapshot ALL local data UPFRONT before any async Firestore read
      let localInvRaw = mergeLocalSources<InventoryItem>(current.inventory, 'doctor_tools_inventory');
      let localCustRaw = mergeLocalSources<Customer>(current.customers, 'doctor_tools_customers');
      let localSupRaw = mergeLocalSources<Supplier>(current.suppliers, 'doctor_tools_suppliers');
      let localInvsRaw = mergeLocalSources<Invoice>(current.invoices, 'doctor_tools_invoices');
      let localPurRaw = mergeLocalSources<PurchaseOrder>(current.purchases, 'doctor_tools_purchases');
      let localNotifsRaw = mergeLocalSources<AppNotification>(
        current.notifications.filter((n) => !String(n.id || '').startsWith('low-stock-')),
        'doctor_tools_notifications'
      ).filter((n) => !String(n.id || '').startsWith('low-stock-'));

      const storedCatNames = loadStorage<string[]>('doctor_tools_categories', []);
      let localCatNames = Array.from(new Set([...current.categories, ...storedCatNames].map((c) => c.trim()).filter(Boolean)));
      let localCatDocsRaw = mergeLocalSources<Category>(current.categoriesDocs, 'doctor_tools_categories_docs');
      let localProfileSnapshot = current.businessProfile;

      // Fetch ALL remote collections + business profile FIRST so cloud is authoritative
      const [
        profileSnap,
        catSnap,
        invSnap,
        custSnap,
        supSnap,
        invsSnap,
        purSnap,
        notifSnap,
      ] = await Promise.all([
        getDoc(doc(db, 'users', uid, 'profile', 'businessProfile')),
        getDocs(buildUserSubcollectionQuery(uid, 'categories', isStoreAdmin)),
        getDocs(buildUserSubcollectionQuery(uid, 'inventory', isStoreAdmin)),
        getDocs(buildUserSubcollectionQuery(uid, 'customers', isStoreAdmin)),
        getDocs(buildUserSubcollectionQuery(uid, 'suppliers', isStoreAdmin)),
        getDocs(buildUserSubcollectionQuery(uid, 'invoices', isStoreAdmin)),
        getDocs(buildUserSubcollectionQuery(uid, 'purchases', isStoreAdmin)),
        getDocs(buildUserSubcollectionQuery(uid, 'notifications', isStoreAdmin)),
      ]);

      const remoteHasAnyData =
        !catSnap.empty ||
        !invSnap.empty ||
        !custSnap.empty ||
        !supSnap.empty ||
        !invsSnap.empty ||
        !purSnap.empty ||
        !notifSnap.empty;

      const personalMigratedKey = personalUid ? `doctor_tools_migrated_personal_v1_${personalUid}` : '';
      let alreadyMigratedPersonal = false;
      try {
        alreadyMigratedPersonal = personalMigratedKey ? localStorage.getItem(personalMigratedKey) === 'true' : true;
      } catch {}

      // One-time legacy migration ONLY when main_store is completely empty (never resurrects deleted docs!)
      if (hasStoreAccess && personalUid && personalUid !== SHARED_STORE_ID && !remoteHasAnyData && !alreadyMigratedPersonal) {
        try {
          const [
            pProfileSnap,
            pCatSnap,
            pInvSnap,
            pCustSnap,
            pSupSnap,
            pInvsSnap,
            pPurSnap,
            pNotifSnap,
          ] = await Promise.all([
            getDoc(doc(db, 'users', personalUid, 'profile', 'businessProfile')),
            getDocs(query(collection(db, 'users', personalUid, 'categories'), where('ownerId', '==', personalUid))),
            getDocs(query(collection(db, 'users', personalUid, 'inventory'), where('ownerId', '==', personalUid))),
            getDocs(query(collection(db, 'users', personalUid, 'customers'), where('ownerId', '==', personalUid))),
            getDocs(query(collection(db, 'users', personalUid, 'suppliers'), where('ownerId', '==', personalUid))),
            getDocs(query(collection(db, 'users', personalUid, 'invoices'), where('ownerId', '==', personalUid))),
            getDocs(query(collection(db, 'users', personalUid, 'purchases'), where('ownerId', '==', personalUid))),
            getDocs(query(collection(db, 'users', personalUid, 'notifications'), where('ownerId', '==', personalUid))),
          ]);

          if (pProfileSnap.exists()) {
            const pProf = pProfileSnap.data() as BusinessProfile;
            if (safeTimestamp(pProf.updatedAt, 0) > safeTimestamp(localProfileSnapshot.updatedAt, 0)) {
              localProfileSnapshot = pProf;
            }
          }

          if (!pCatSnap.empty) {
            const pCatDocs: Category[] = pCatSnap.docs
              .map((d) => ({
                id: d.id,
                name: typeof d.data().name === 'string' ? d.data().name.trim() : '',
                createdAt: typeof d.data().createdAt === 'number' ? d.data().createdAt : now,
                updatedAt: typeof d.data().updatedAt === 'number' ? d.data().updatedAt : now,
              }))
              .filter((c) => Boolean(c.name));
            localCatDocsRaw = mergeByIdNewest(localCatDocsRaw, pCatDocs);
            localCatNames = Array.from(new Set([...localCatNames, ...pCatDocs.map((c) => c.name)]));
          }
          if (!pInvSnap.empty) {
            localInvRaw = mergeByIdNewest(
              localInvRaw,
              pInvSnap.docs.map((d) => ({ ...d.data(), id: d.id } as InventoryItem))
            );
          }
          if (!pCustSnap.empty) {
            localCustRaw = mergeByIdNewest(
              localCustRaw,
              pCustSnap.docs.map((d) => ({ ...d.data(), id: d.id } as Customer))
            );
          }
          if (!pSupSnap.empty) {
            localSupRaw = mergeByIdNewest(
              localSupRaw,
              pSupSnap.docs.map((d) => ({ ...d.data(), id: d.id } as Supplier))
            );
          }
          if (!pInvsSnap.empty) {
            localInvsRaw = mergeByIdNewest(
              localInvsRaw,
              pInvsSnap.docs.map((d) => ({ ...d.data(), id: d.id } as Invoice))
            );
          }
          if (!pPurSnap.empty) {
            localPurRaw = mergeByIdNewest(
              localPurRaw,
              pPurSnap.docs.map((d) => ({ ...d.data(), id: d.id } as PurchaseOrder))
            );
          }
          if (!pNotifSnap.empty) {
            localNotifsRaw = mergeByIdNewest(
              localNotifsRaw,
              pNotifSnap.docs.map((d) => ({ ...d.data(), id: d.id } as AppNotification))
            );
          }
        } catch {
          // Non-fatal: continue reconciling against main_store
        }
      }
      if (personalMigratedKey && (remoteHasAnyData || !alreadyMigratedPersonal)) {
        try { localStorage.setItem(personalMigratedKey, 'true'); } catch {}
      }

      // Track whether this workspace has synced with cloud before
      const cloudSyncedFlagKey = `doctor_tools_cloud_synced_v1_${uid}`;
      let hasSyncedCloudBefore = false;
      try {
        hasSyncedCloudBefore = localStorage.getItem(cloudSyncedFlagKey) === 'true';
      } catch {}

      // Once cloud has data or device has previously synced, Firestore is strictly authoritative:
      // only pending offline local writes (dirtyWrites) are uploaded, so deleted records NEVER return!
      const isCloudAuthoritative = remoteHasAnyData || hasSyncedCloudBefore;

      const pendingDeletesMap = getPendingDeletesMap(uid);
      const dirtyWritesMap = getDirtyWritesMap(uid);

      const pendingDelCat = new Set(pendingDeletesMap.categories);
      const pendingDelInv = new Set(pendingDeletesMap.inventory);
      const pendingDelCust = new Set(pendingDeletesMap.customers);
      const pendingDelSup = new Set(pendingDeletesMap.suppliers);
      const pendingDelInvs = new Set(pendingDeletesMap.invoices);
      const pendingDelPur = new Set(pendingDeletesMap.purchases);
      const pendingDelNotif = new Set(pendingDeletesMap.notifications);

      const dirtyCat = new Set(dirtyWritesMap.categories);
      const dirtyInv = new Set(dirtyWritesMap.inventory);
      const dirtyCust = new Set(dirtyWritesMap.customers);
      const dirtySup = new Set(dirtyWritesMap.suppliers);
      const dirtyInvs = new Set(dirtyWritesMap.invoices);
      const dirtyPur = new Set(dirtyWritesMap.purchases);
      const dirtyNotif = new Set(dirtyWritesMap.notifications);

      // Save an automatic local safety snapshot before cloud reconciliation if there is any real data
      if (
        localInvRaw.length > 0 ||
        localCustRaw.length > 0 ||
        localSupRaw.length > 0 ||
        localInvsRaw.length > 0 ||
        localPurRaw.length > 0
      ) {
        try {
          const safetyBackup = buildFullSystemBackup({
            businessProfile: localProfileSnapshot,
            categories: localCatNames,
            categoriesDocs: localCatDocsRaw,
            inventory: localInvRaw,
            customers: localCustRaw,
            suppliers: localSupRaw,
            invoices: localInvsRaw,
            purchases: localPurRaw,
            notifications: localNotifsRaw,
          });
          localStorage.setItem('doctor_tools_safety_snapshot_v1', JSON.stringify(safetyBackup));
        } catch {
          // Ignore storage quota warnings for safety snapshot
        }
      }

      // Normalize any legacy invalid Firestore IDs
      const invIdMap = new Map<string, string>();
      const localInv = localInvRaw
        .filter((item) => !pendingDelInv.has(item.id))
        .map((item) => {
          if (isValidFirestoreId(item.id)) return item;
          const nextId = makeLocalDocId('inv');
          invIdMap.set(item.id, nextId);
          return { ...item, id: nextId };
        });

      const custIdMap = new Map<string, string>();
      const localCust = localCustRaw
        .filter((c) => !pendingDelCust.has(c.id))
        .map((c) => {
          if (isValidFirestoreId(c.id)) return c;
          const nextId = makeLocalDocId('cust');
          custIdMap.set(c.id, nextId);
          return { ...c, id: nextId };
        });

      const supIdMap = new Map<string, string>();
      const localSup = localSupRaw
        .filter((s) => !pendingDelSup.has(s.id))
        .map((s) => {
          if (isValidFirestoreId(s.id)) return s;
          const nextId = makeLocalDocId('sup');
          supIdMap.set(s.id, nextId);
          return { ...s, id: nextId };
        });

      const localInvs = localInvsRaw
        .filter((inv) => !pendingDelInvs.has(inv.id))
        .map((inv) => {
          const nextId = isValidFirestoreId(inv.id) ? inv.id : makeLocalDocId('invdoc');
          const mappedCustomerId = custIdMap.get(inv.customerId) || inv.customerId;
          const mappedItems = Array.isArray(inv.items)
            ? inv.items.map((it) => ({ ...it, itemId: invIdMap.get(it.itemId) || it.itemId }))
            : [];
          return { ...inv, id: nextId, customerId: mappedCustomerId, items: mappedItems };
        });

      const localPur = localPurRaw
        .filter((p) => !pendingDelPur.has(p.id))
        .map((p) => {
          const nextId = isValidFirestoreId(p.id) ? p.id : makeLocalDocId('pur');
          const mappedSupplierId = supIdMap.get(p.supplierId) || p.supplierId;
          const mappedItems = Array.isArray(p.items)
            ? p.items.map((it) => ({ ...it, itemId: invIdMap.get(it.itemId) || it.itemId }))
            : [];
          return { ...p, id: nextId, supplierId: mappedSupplierId, items: mappedItems };
        });

      const localNotifs = localNotifsRaw
        .filter((n) => !pendingDelNotif.has(n.id))
        .map((n) => (isValidFirestoreId(n.id) ? n : { ...n, id: makeLocalDocId('notif') }));

      const writeOps: Array<(batch: WriteBatch) => void> = [];

      // 1. Business Profile reconciliation
      let finalProfile = localProfileSnapshot;
      const profileRef = doc(db, 'users', uid, 'profile', 'businessProfile');
      if (!profileSnap.exists()) {
        const payload = sanitizeProfilePayload(
          uid,
          localProfileSnapshot,
          localProfileSnapshot.createdAt || now,
          localProfileSnapshot.updatedAt || now
        );
        writeOps.push((batch) => batch.set(profileRef, payload));
        finalProfile = {
          ...localProfileSnapshot,
          createdAt: payload.createdAt,
          updatedAt: payload.updatedAt,
        };
      } else {
        const remoteProfRaw = profileSnap.data();
        const remoteProf = remoteProfRaw as BusinessProfile;
        const localUpdated = safeTimestamp(localProfileSnapshot.updatedAt, 0);
        const remoteUpdated = safeTimestamp(remoteProf.updatedAt, 0);
        const needsLegacyBackfill =
          (!remoteProfRaw.ownerId || !remoteProfRaw.createdAt) &&
          (!remoteProfRaw.ownerId || remoteProfRaw.ownerId === uid);
        if (localUpdated > remoteUpdated) {
          const preservedCreatedAt = safeTimestamp(remoteProf.createdAt, localProfileSnapshot.createdAt || now);
          const payload = sanitizeProfilePayload(uid, localProfileSnapshot, preservedCreatedAt, localUpdated);
          writeOps.push((batch) => batch.set(profileRef, payload));
          finalProfile = {
            ...localProfileSnapshot,
            createdAt: payload.createdAt,
            updatedAt: payload.updatedAt,
          };
        } else {
          finalProfile = {
            ...remoteProf,
            description:
              !remoteProf.description || remoteProf.description === 'نظام إدارة العيادات والمستلزمات الطبية المتكامل'
                ? 'نظام متكامل لإدارة قطع غيار السيارات والعدد والأدوات'
                : remoteProf.description,
          };
          if (needsLegacyBackfill) {
            const payload = sanitizeProfilePayload(
              uid,
              finalProfile,
              safeTimestamp(remoteProf.createdAt, now),
              safeTimestamp(remoteProf.updatedAt, now)
            );
            writeOps.push((batch) => batch.set(profileRef, payload));
          }
        }
      }

      // 2. Categories reconciliation
      const remoteCatsByName = new Map<string, Category>();
      catSnap.docs.forEach((d) => {
        if (pendingDelCat.has(d.id)) {
          if (isValidFirestoreId(d.id)) {
            writeOps.push((batch) => batch.delete(doc(db, 'users', uid, 'categories', d.id)));
          }
          return;
        }
        const data = d.data();
        const name = typeof data.name === 'string' ? data.name.trim() : '';
        if (name) {
          const createdAt = typeof data.createdAt === 'number' && data.createdAt > 0 ? data.createdAt : now;
          const updatedAt = typeof data.updatedAt === 'number' && data.updatedAt > 0 ? data.updatedAt : now;
          remoteCatsByName.set(name, {
            id: d.id,
            name,
            createdAt,
            updatedAt,
          });
          if ((!data.ownerId || !data.createdAt) && (!data.ownerId || data.ownerId === uid) && isValidFirestoreId(d.id)) {
            writeOps.push((batch) =>
              batch.set(doc(db, 'users', uid, 'categories', d.id), {
                ownerId: uid,
                name: clampNonEmptyString(name, 100, 'أخرى'),
                createdAt,
                updatedAt,
              })
            );
          }
        }
      });

      const localCatDocByName = new Map<string, Category>();
      localCatDocsRaw.forEach((c) => {
        if (c.name && c.name.trim() && !pendingDelCat.has(c.id)) {
          localCatDocByName.set(c.name.trim(), c);
        }
      });

      for (const name of localCatNames) {
        if (!remoteCatsByName.has(name)) {
          const existingLocalDoc = localCatDocByName.get(name);
          const isDirty = existingLocalDoc ? dirtyCat.has(existingLocalDoc.id) : false;
          if (!isCloudAuthoritative || isDirty) {
            const catId =
              existingLocalDoc && isValidFirestoreId(existingLocalDoc.id)
                ? existingLocalDoc.id
                : makeLocalDocId('cat');
            const createdAt = safeTimestamp(existingLocalDoc?.createdAt, now);
            const updatedAt = safeTimestamp(existingLocalDoc?.updatedAt, now);
            const safeName = clampNonEmptyString(name, 100, 'أخرى');
            writeOps.push((batch) =>
              batch.set(doc(db, 'users', uid, 'categories', catId), {
                ownerId: uid,
                name: safeName,
                createdAt,
                updatedAt,
              })
            );
            remoteCatsByName.set(safeName, { id: catId, name: safeName, createdAt, updatedAt });
          }
        }
      }
      const mergedCatDocs = Array.from(remoteCatsByName.values());
      const mergedCatNames = mergedCatDocs.map((c) => c.name);

      // 3. Inventory reconciliation
      const remoteInvMap = new Map<string, InventoryItem>();
      invSnap.docs.forEach((d) => {
        if (pendingDelInv.has(d.id)) {
          if (isValidFirestoreId(d.id)) {
            writeOps.push((batch) => batch.delete(doc(db, 'users', uid, 'inventory', d.id)));
          }
          return;
        }
        const data = d.data();
        const item = { ...data, id: d.id } as InventoryItem;
        remoteInvMap.set(d.id, item);
        if ((!data.ownerId || !data.createdAt) && (!data.ownerId || data.ownerId === uid) && isValidFirestoreId(d.id)) {
          const payload = sanitizeInventoryPayload(uid, item, item.createdAt || now, item.updatedAt || now);
          writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'inventory', d.id), payload));
        }
      });
      for (const item of localInv) {
        const remote = remoteInvMap.get(item.id);
        const isDirty = dirtyInv.has(item.id);
        if (!remote) {
          if (!isCloudAuthoritative || isDirty) {
            const payload = sanitizeInventoryPayload(uid, item, item.createdAt || now, item.updatedAt || now);
            writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'inventory', item.id), payload));
            remoteInvMap.set(item.id, { ...item, createdAt: payload.createdAt, updatedAt: payload.updatedAt });
          }
        } else if (isDirty && safeTimestamp(item.updatedAt, 0) > safeTimestamp(remote.updatedAt, 0)) {
          const preservedCreated = safeTimestamp(remote.createdAt, item.createdAt || now);
          const payload = sanitizeInventoryPayload(uid, item, preservedCreated, safeTimestamp(item.updatedAt, now));
          writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'inventory', item.id), payload));
          remoteInvMap.set(item.id, { ...item, createdAt: payload.createdAt, updatedAt: payload.updatedAt });
        }
      }
      const mergedInv = Array.from(remoteInvMap.values()).sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));

      // 4. Customers reconciliation
      const remoteCustMap = new Map<string, Customer>();
      custSnap.docs.forEach((d) => {
        if (pendingDelCust.has(d.id)) {
          if (isValidFirestoreId(d.id)) {
            writeOps.push((batch) => batch.delete(doc(db, 'users', uid, 'customers', d.id)));
          }
          return;
        }
        const data = d.data();
        const cust = { ...data, id: d.id, balance: roundMoney(safeNum(data.balance, 0)) } as Customer;
        remoteCustMap.set(d.id, cust);
        if ((!data.ownerId || !data.createdAt) && (!data.ownerId || data.ownerId === uid) && isValidFirestoreId(d.id)) {
          const payload = sanitizeCustomerPayload(uid, cust, cust.serialNumber, cust.createdAt || now, cust.updatedAt || now);
          writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'customers', d.id), payload));
        }
      });
      for (const c of localCust) {
        const remote = remoteCustMap.get(c.id);
        const isDirty = dirtyCust.has(c.id);
        if (!remote) {
          if (!isCloudAuthoritative || isDirty) {
            const payload = sanitizeCustomerPayload(uid, c, c.serialNumber, c.createdAt || now, c.updatedAt || now);
            writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'customers', c.id), payload));
            remoteCustMap.set(c.id, { ...c, createdAt: payload.createdAt, updatedAt: payload.updatedAt });
          }
        } else if (isDirty && safeTimestamp(c.updatedAt, 0) > safeTimestamp(remote.updatedAt, 0)) {
          const preservedCreated = safeTimestamp(remote.createdAt, c.createdAt || now);
          const payload = sanitizeCustomerPayload(uid, c, c.serialNumber || remote.serialNumber, preservedCreated, safeTimestamp(c.updatedAt, now));
          writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'customers', c.id), payload));
          remoteCustMap.set(c.id, { ...c, createdAt: payload.createdAt, updatedAt: payload.updatedAt });
        }
      }
      const mergedCust = Array.from(remoteCustMap.values()).sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));

      // 5. Suppliers reconciliation
      const remoteSupMap = new Map<string, Supplier>();
      supSnap.docs.forEach((d) => {
        if (pendingDelSup.has(d.id)) {
          if (isValidFirestoreId(d.id)) {
            writeOps.push((batch) => batch.delete(doc(db, 'users', uid, 'suppliers', d.id)));
          }
          return;
        }
        const data = d.data();
        const sup = { ...data, id: d.id, balance: roundMoney(safeNum(data.balance, 0)) } as Supplier;
        remoteSupMap.set(d.id, sup);
        if ((!data.ownerId || !data.createdAt) && (!data.ownerId || data.ownerId === uid) && isValidFirestoreId(d.id)) {
          const payload = sanitizeSupplierPayload(uid, sup, sup.createdAt || now, sup.updatedAt || now);
          writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'suppliers', d.id), payload));
        }
      });
      for (const s of localSup) {
        const remote = remoteSupMap.get(s.id);
        const isDirty = dirtySup.has(s.id);
        if (!remote) {
          if (!isCloudAuthoritative || isDirty) {
            const payload = sanitizeSupplierPayload(uid, s, s.createdAt || now, s.updatedAt || now);
            writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'suppliers', s.id), payload));
            remoteSupMap.set(s.id, { ...s, createdAt: payload.createdAt, updatedAt: payload.updatedAt });
          }
        } else if (isDirty && safeTimestamp(s.updatedAt, 0) > safeTimestamp(remote.updatedAt, 0)) {
          const preservedCreated = safeTimestamp(remote.createdAt, s.createdAt || now);
          const payload = sanitizeSupplierPayload(uid, s, preservedCreated, safeTimestamp(s.updatedAt, now));
          writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'suppliers', s.id), payload));
          remoteSupMap.set(s.id, { ...s, createdAt: payload.createdAt, updatedAt: payload.updatedAt });
        }
      }
      const mergedSup = Array.from(remoteSupMap.values()).sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));

      // 6. Invoices reconciliation
      const remoteInvsMap = new Map<string, Invoice>();
      invsSnap.docs.forEach((d) => {
        if (pendingDelInvs.has(d.id)) {
          if (isValidFirestoreId(d.id)) {
            writeOps.push((batch) => batch.delete(doc(db, 'users', uid, 'invoices', d.id)));
          }
          return;
        }
        const data = d.data();
        const inv = { ...data, id: d.id } as Invoice;
        remoteInvsMap.set(d.id, inv);
        if ((!data.ownerId || !data.createdAt) && (!data.ownerId || data.ownerId === uid) && isValidFirestoreId(d.id)) {
          const payload = sanitizeInvoicePayload(uid, inv, inv.invoiceNumber, inv.createdAt || now, inv.updatedAt || now);
          writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'invoices', d.id), payload));
        }
      });
      for (const inv of localInvs) {
        const remote = remoteInvsMap.get(inv.id);
        const isDirty = dirtyInvs.has(inv.id);
        if (!remote) {
          if (!isCloudAuthoritative || isDirty) {
            const payload = sanitizeInvoicePayload(uid, inv, inv.invoiceNumber, inv.createdAt || now, inv.updatedAt || now);
            writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'invoices', inv.id), payload));
            remoteInvsMap.set(inv.id, { ...inv, createdAt: payload.createdAt as number, updatedAt: payload.updatedAt as number });
          }
        } else if (isDirty && safeTimestamp(inv.updatedAt, 0) > safeTimestamp(remote.updatedAt, 0)) {
          const preservedCreated = safeTimestamp(remote.createdAt, inv.createdAt || now);
          const payload = sanitizeInvoicePayload(uid, inv, inv.invoiceNumber || remote.invoiceNumber, preservedCreated, safeTimestamp(inv.updatedAt, now));
          writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'invoices', inv.id), payload));
          remoteInvsMap.set(inv.id, { ...inv, createdAt: payload.createdAt as number, updatedAt: payload.updatedAt as number });
        }
      }
      const mergedInvs = Array.from(remoteInvsMap.values()).sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));

      // 7. Purchases reconciliation
      const remotePurMap = new Map<string, PurchaseOrder>();
      purSnap.docs.forEach((d) => {
        if (pendingDelPur.has(d.id)) {
          if (isValidFirestoreId(d.id)) {
            writeOps.push((batch) => batch.delete(doc(db, 'users', uid, 'purchases', d.id)));
          }
          return;
        }
        const data = d.data();
        const pur = { ...data, id: d.id } as PurchaseOrder;
        remotePurMap.set(d.id, pur);
        if ((!data.ownerId || !data.createdAt) && (!data.ownerId || data.ownerId === uid) && isValidFirestoreId(d.id)) {
          const payload = sanitizePurchasePayload(uid, pur, pur.createdAt || now, pur.updatedAt || now);
          writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'purchases', d.id), payload));
        }
      });
      for (const p of localPur) {
        const remote = remotePurMap.get(p.id);
        const isDirty = dirtyPur.has(p.id);
        if (!remote) {
          if (!isCloudAuthoritative || isDirty) {
            const payload = sanitizePurchasePayload(uid, p, p.createdAt || now, p.updatedAt || now);
            writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'purchases', p.id), payload));
            remotePurMap.set(p.id, { ...p, createdAt: payload.createdAt, updatedAt: payload.updatedAt });
          }
        } else if (isDirty && safeTimestamp(p.updatedAt, 0) > safeTimestamp(remote.updatedAt, 0)) {
          const preservedCreated = safeTimestamp(remote.createdAt, p.createdAt || now);
          const payload = sanitizePurchasePayload(uid, p, preservedCreated, safeTimestamp(p.updatedAt, now));
          writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'purchases', p.id), payload));
          remotePurMap.set(p.id, { ...p, createdAt: payload.createdAt, updatedAt: payload.updatedAt });
        }
      }
      const mergedPur = Array.from(remotePurMap.values()).sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));

      // 8. Notifications reconciliation
      const remoteNotifMap = new Map<string, AppNotification>();
      notifSnap.docs.forEach((d) => {
        if (pendingDelNotif.has(d.id)) {
          if (isValidFirestoreId(d.id)) {
            writeOps.push((batch) => batch.delete(doc(db, 'users', uid, 'notifications', d.id)));
          }
          return;
        }
        const data = d.data();
        const notif = { ...data, id: d.id } as AppNotification;
        remoteNotifMap.set(d.id, notif);
        if ((!data.ownerId || !data.createdAt) && (!data.ownerId || data.ownerId === uid) && isValidFirestoreId(d.id)) {
          const payload = sanitizeNotificationPayload(uid, notif, notif.createdAt || now, notif.updatedAt || now);
          writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'notifications', d.id), payload));
        }
      });
      for (const n of localNotifs) {
        const remote = remoteNotifMap.get(n.id);
        const isDirty = dirtyNotif.has(n.id);
        if (!remote) {
          if (!isCloudAuthoritative || isDirty) {
            const payload = sanitizeNotificationPayload(uid, n, n.createdAt || now, n.updatedAt || now);
            writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'notifications', n.id), payload));
            remoteNotifMap.set(n.id, { ...n, createdAt: payload.createdAt, updatedAt: payload.updatedAt });
          }
        } else if (isDirty && safeTimestamp(n.updatedAt, 0) > safeTimestamp(remote.updatedAt, 0)) {
          const preservedCreated = safeTimestamp(remote.createdAt, n.createdAt || now);
          const payload = sanitizeNotificationPayload(uid, n, preservedCreated, safeTimestamp(n.updatedAt, now));
          writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'notifications', n.id), payload));
          remoteNotifMap.set(n.id, { ...n, createdAt: payload.createdAt, updatedAt: payload.updatedAt });
        }
      }
      const mergedNotifs = Array.from(remoteNotifMap.values());

      // Commit all pending uploads/deletes in safe chunked batches (max 400 writes per batch)
      if (writeOps.length > 0) {
        await commitOpsInChunks(writeOps);
      }

      // Clear pending deletes & dirty writes only after Firestore commit succeeds
      clearAllSyncTrackers(uid);
      try {
        localStorage.setItem(cloudSyncedFlagKey, 'true');
      } catch {}

      // Apply merged data synchronously to latestStateRef, React state, and localStorage
      latestStateRef.current.businessProfile = finalProfile;
      latestStateRef.current.categoriesDocs = mergedCatDocs;
      latestStateRef.current.categories = mergedCatNames;
      latestStateRef.current.inventory = mergedInv;
      latestStateRef.current.customers = mergedCust;
      latestStateRef.current.suppliers = mergedSup;
      latestStateRef.current.invoices = mergedInvs;
      latestStateRef.current.purchases = mergedPur;
      latestStateRef.current.notifications = mergedNotifs;

      setBusinessProfile(finalProfile);
      setCategoriesDocs(mergedCatDocs);
      setCategories(mergedCatNames);
      setInventory(mergedInv);
      setCustomers(mergedCust);
      setSuppliers(mergedSup);
      setInvoices(mergedInvs);
      setPurchases(mergedPur);
      setNotifications(mergedNotifs);

      try {
        localStorage.setItem('doctor_tools_profile', JSON.stringify(finalProfile));
        localStorage.setItem('doctor_tools_categories_docs', JSON.stringify(mergedCatDocs));
        localStorage.setItem('doctor_tools_categories', JSON.stringify(mergedCatNames));
        localStorage.setItem('doctor_tools_inventory', JSON.stringify(mergedInv));
        localStorage.setItem('doctor_tools_customers', JSON.stringify(mergedCust));
        localStorage.setItem('doctor_tools_suppliers', JSON.stringify(mergedSup));
        localStorage.setItem('doctor_tools_invoices', JSON.stringify(mergedInvs));
        localStorage.setItem('doctor_tools_purchases', JSON.stringify(mergedPur));
        localStorage.setItem('doctor_tools_notifications', JSON.stringify(mergedNotifs));
      } catch {
        // Ignore localStorage write failures
      }

      const verifiedAt = new Date();
      const verifiedStats: CloudSyncStats = {
        inventory: mergedInv.length,
        categories: mergedCatDocs.length,
        customers: mergedCust.length,
        suppliers: mergedSup.length,
        invoices: mergedInvs.length,
        purchases: mergedPur.length,
        notifications: mergedNotifs.length,
        hasProfile: true,
        verifiedAt,
      };

      setCloudStats(verifiedStats);
      setSyncStatus('synced');
      setLastSyncTime(verifiedAt);
      setLastSyncError(null);
      setSyncedSessionKey(syncSessionKey);

      return {
        success: true,
        uploadedCount: writeOps.length,
        stats: verifiedStats,
      };
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
      setSyncStatus('error');
      setLastSyncError(errorMsg);
      return {
        success: false,
        uploadedCount: 0,
        stats: cloudStatsRef.current,
        error: errorMsg,
      };
    } finally {
      isSyncingRef.current = false;
    }
  }, [canUseCloud, hasStoreAccess, isStoreAdmin, personalUid, syncSessionKey, uid]);

  // Initial safe reconciliation once per authenticated session (runs BEFORE live listeners attach)
  useEffect(() => {
    if (canUseCloud && syncSessionKey && initialSyncedSessionRef.current !== syncSessionKey) {
      initialSyncedSessionRef.current = syncSessionKey;
      syncNow().then((res) => {
        // Allow automatic retry (e.g. on reconnect or manual click) if initial sync failed
        if (!res.success && initialSyncedSessionRef.current === syncSessionKey) {
          initialSyncedSessionRef.current = null;
        }
      });
    }
    if (!syncSessionKey) {
      initialSyncedSessionRef.current = null;
      setSyncedSessionKey(null);
      setCloudStats(null);
      setLastSyncError(null);
    }
  }, [canUseCloud, syncSessionKey, syncNow]);

  const triggerAutoBackupDownload = useCallback(() => {
    try {
      const current = latestStateRef.current;
      let currentTheme: 'light' | 'dark' | 'system' | undefined;
      try {
        const savedTheme = localStorage.getItem('autoserv_theme');
        if (savedTheme === 'light' || savedTheme === 'dark' || savedTheme === 'system') {
          currentTheme = savedTheme;
        }
      } catch {}

      const autoBackup = buildFullSystemBackup({
        businessProfile: current.businessProfile,
        categories: current.categories,
        categoriesDocs: current.categoriesDocs,
        inventory: current.inventory,
        customers: current.customers,
        suppliers: current.suppliers,
        invoices: current.invoices,
        purchases: current.purchases,
        notifications: current.notifications,
        theme: currentTheme,
      });

      const nowMs = Date.now();
      try {
        localStorage.setItem('doctor_tools_last_auto_backup_at', autoBackup.exportedAt);
        localStorage.setItem('doctor_tools_last_auto_backup_download_ts', String(nowMs));
        localStorage.setItem('doctor_tools_last_auto_backup_ts', String(nowMs));
        localStorage.setItem('doctor_tools_last_backup_at', autoBackup.exportedAt);
      } catch {}
      setLastAutoBackupAt(autoBackup.exportedAt);

      const jsonString = JSON.stringify(autoBackup, null, 2);

      // Save latest snapshot locally as an extra safety net (ignore quota errors for very large DBs)
      try {
        localStorage.setItem('doctor_tools_auto_backup_file', jsonString);
      } catch {}

      // Automatically download the .json backup file to the user's device
      const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const nowDate = new Date(nowMs);
      const pad = (n: number) => String(n).padStart(2, '0');
      const stamp = `${nowDate.getFullYear()}-${pad(nowDate.getMonth() + 1)}-${pad(nowDate.getDate())}_${pad(nowDate.getHours())}-${pad(nowDate.getMinutes())}`;
      const fileName = `doctor-tools-auto-backup-${stamp}.json`;

      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) {
      console.warn('Auto backup download failed:', e);
    }
  }, []);

  // Automatically download a full system backup every 12 hours
  useEffect(() => {
    if (!uid || !autoBackupEnabled) return;
    // Wait until initial cloud sync has completed so we never download an empty pre-sync snapshot
    if (canUseCloud && syncedSessionKey !== syncSessionKey) return;

    const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;
    const LAST_AUTO_DOWNLOAD_KEY = 'doctor_tools_last_auto_backup_download_ts';

    const checkAndRunAutoBackup = () => {
      try {
        if (isRestoringRef.current) return;
        const lastTs = Number(localStorage.getItem(LAST_AUTO_DOWNLOAD_KEY) || 0);
        const now = Date.now();

        if (now - lastTs >= TWELVE_HOURS_MS) {
          // Stamp immediately before download to prevent duplicate downloads across multiple open tabs
          localStorage.setItem(LAST_AUTO_DOWNLOAD_KEY, String(now));
          triggerAutoBackupDownload();
        }
      } catch (e) {
        console.warn('Auto backup check failed:', e);
      }
    };

    // Slight delay after sync so latestStateRef is flushed with fresh cloud records
    const initialTimer = setTimeout(checkAndRunAutoBackup, 1500);
    const interval = setInterval(checkAndRunAutoBackup, 5 * 60 * 1000); // Check every 5 minutes

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        checkAndRunAutoBackup();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);

    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
    };
  }, [uid, canUseCloud, syncSessionKey, syncedSessionKey, autoBackupEnabled, triggerAutoBackupDownload]);

  // Automatically reconcile any offline changes when internet connection returns
  useEffect(() => {
    if (!canUseCloud || !uid) return;
    const handleOnline = () => {
      syncNow();
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [canUseCloud, uid, syncNow]);

  // Firestore Real-Time Live Sync Listeners (ONLY attached AFTER initial safe reconciliation finishes)
  useEffect(() => {
    if (!canUseCloud || !uid || !syncSessionKey || syncedSessionKey !== syncSessionKey) {
      return;
    }

    let active = true;

    const updateStat = (partial: Partial<CloudSyncStats>) => {
      const nowDate = new Date();
      setCloudStats((prev) => ({
        inventory: prev?.inventory ?? 0,
        categories: prev?.categories ?? 0,
        customers: prev?.customers ?? 0,
        suppliers: prev?.suppliers ?? 0,
        invoices: prev?.invoices ?? 0,
        purchases: prev?.purchases ?? 0,
        notifications: prev?.notifications ?? 0,
        hasProfile: prev?.hasProfile ?? true,
        ...partial,
        verifiedAt: nowDate,
      }));
    };

    const unsubs = [
      onSnapshot(doc(db, 'users', uid, 'profile', 'businessProfile'), (docSnap) => {
        if (!active || isRestoringRef.current || isSyncingRef.current) return;
        setSyncStatus('synced');
        setLastSyncError(null);
        setLastSyncTime(new Date());
        updateStat({ hasProfile: docSnap.exists() });
        if (docSnap.exists()) {
          const prof = docSnap.data() as BusinessProfile;
          if (!prof.description || prof.description === 'نظام إدارة العيادات والمستلزمات الطبية المتكامل') {
            prof.description = 'نظام متكامل لإدارة قطع غيار السيارات والعدد والأدوات';
          }
          setBusinessProfile(prof);
          saveStorageDebounced('doctor_tools_profile', prof, 0);
        }
      }, (e) => {
        handleFirestoreError(e, OperationType.GET, `users/${uid}/profile/businessProfile`);
        setSyncStatus('error');
        setLastSyncError(e.message);
      }),

      onSnapshot(buildUserSubcollectionQuery(uid, 'categories', isStoreAdmin), (snap) => {
        if (!active || isRestoringRef.current || isSyncingRef.current) return;
        setSyncStatus('synced');
        setLastSyncError(null);
        setLastSyncTime(new Date());
        const pendingDel = new Set(getPendingDeletesMap(uid).categories);
        const cats = snap.docs
          .filter(t => !pendingDel.has(t.id))
          .map(t => ({
            id: t.id,
            name: t.data().name,
            createdAt: t.data().createdAt,
            updatedAt: t.data().updatedAt,
          }))
          .filter(c => typeof c.name === 'string' && c.name.trim().length > 0);
        updateStat({ categories: cats.length });
        const catNames = cats.map(c => c.name);
        latestStateRef.current.categoriesDocs = cats;
        latestStateRef.current.categories = catNames;
        setCategoriesDocs(cats);
        setCategories(catNames);
        saveStorageDebounced('doctor_tools_categories', catNames, 0);
        saveStorageDebounced('doctor_tools_categories_docs', cats, 0);
      }, (e) => {
        handleFirestoreError(e, OperationType.LIST, `users/${uid}/categories`);
        setSyncStatus('error');
        setLastSyncError(e.message);
      }),

      onSnapshot(buildUserSubcollectionQuery(uid, 'inventory', isStoreAdmin), (snap) => {
        if (!active || isRestoringRef.current || isSyncingRef.current) return;
        setSyncStatus('synced');
        setLastSyncError(null);
        setLastSyncTime(new Date());
        const pendingDel = new Set(getPendingDeletesMap(uid).inventory);
        const list = snap.docs
          .filter(d => !pendingDel.has(d.id))
          .map(d => ({ ...d.data(), id: d.id } as InventoryItem))
          .sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));
        updateStat({ inventory: list.length });
        latestStateRef.current.inventory = list;
        setInventory(list);
        saveStorageDebounced('doctor_tools_inventory', list, 0);
      }, (e) => {
        handleFirestoreError(e, OperationType.LIST, `users/${uid}/inventory`);
        setSyncStatus('error');
        setLastSyncError(e.message);
      }),

      onSnapshot(buildUserSubcollectionQuery(uid, 'customers', isStoreAdmin), (snap) => {
        if (!active || isRestoringRef.current || isSyncingRef.current) return;
        setSyncStatus('synced');
        setLastSyncError(null);
        setLastSyncTime(new Date());
        const pendingDel = new Set(getPendingDeletesMap(uid).customers);
        const list = snap.docs
          .filter(d => !pendingDel.has(d.id))
          .map(d => {
            const data = d.data();
            return { ...data, id: d.id, balance: roundMoney(safeNum(data.balance, 0)) } as Customer;
          })
          .sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));
        updateStat({ customers: list.length });
        latestStateRef.current.customers = list;
        setCustomers(list);
        saveStorageDebounced('doctor_tools_customers', list, 0);
      }, (e) => {
        handleFirestoreError(e, OperationType.LIST, `users/${uid}/customers`);
        setSyncStatus('error');
        setLastSyncError(e.message);
      }),

      onSnapshot(buildUserSubcollectionQuery(uid, 'suppliers', isStoreAdmin), (snap) => {
        if (!active || isRestoringRef.current || isSyncingRef.current) return;
        setSyncStatus('synced');
        setLastSyncError(null);
        setLastSyncTime(new Date());
        const pendingDel = new Set(getPendingDeletesMap(uid).suppliers);
        const list = snap.docs
          .filter(d => !pendingDel.has(d.id))
          .map(d => {
            const data = d.data();
            return { ...data, id: d.id, balance: roundMoney(safeNum(data.balance, 0)) } as Supplier;
          })
          .sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));
        updateStat({ suppliers: list.length });
        latestStateRef.current.suppliers = list;
        setSuppliers(list);
        saveStorageDebounced('doctor_tools_suppliers', list, 0);
      }, (e) => {
        handleFirestoreError(e, OperationType.LIST, `users/${uid}/suppliers`);
        setSyncStatus('error');
        setLastSyncError(e.message);
      }),

      onSnapshot(buildUserSubcollectionQuery(uid, 'invoices', isStoreAdmin), (snap) => {
        if (!active || isRestoringRef.current || isSyncingRef.current) return;
        setSyncStatus('synced');
        setLastSyncError(null);
        setLastSyncTime(new Date());
        const pendingDel = new Set(getPendingDeletesMap(uid).invoices);
        const list = snap.docs
          .filter(d => !pendingDel.has(d.id))
          .map(d => ({ ...d.data(), id: d.id } as Invoice))
          .sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));
        updateStat({ invoices: list.length });
        latestStateRef.current.invoices = list;
        setInvoices(list);
        saveStorageDebounced('doctor_tools_invoices', list, 0);
      }, (e) => {
        handleFirestoreError(e, OperationType.LIST, `users/${uid}/invoices`);
        setSyncStatus('error');
        setLastSyncError(e.message);
      }),

      onSnapshot(buildUserSubcollectionQuery(uid, 'purchases', isStoreAdmin), (snap) => {
        if (!active || isRestoringRef.current || isSyncingRef.current) return;
        setSyncStatus('synced');
        setLastSyncError(null);
        setLastSyncTime(new Date());
        const pendingDel = new Set(getPendingDeletesMap(uid).purchases);
        const list = snap.docs
          .filter(d => !pendingDel.has(d.id))
          .map(d => ({ ...d.data(), id: d.id } as PurchaseOrder))
          .sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));
        updateStat({ purchases: list.length });
        latestStateRef.current.purchases = list;
        setPurchases(list);
        saveStorageDebounced('doctor_tools_purchases', list, 0);
      }, (e) => {
        handleFirestoreError(e, OperationType.LIST, `users/${uid}/purchases`);
        setSyncStatus('error');
        setLastSyncError(e.message);
      }),

      onSnapshot(buildUserSubcollectionQuery(uid, 'notifications', isStoreAdmin), (snap) => {
        if (!active || isRestoringRef.current || isSyncingRef.current) return;
        setSyncStatus('synced');
        setLastSyncError(null);
        setLastSyncTime(new Date());
        const pendingDel = new Set(getPendingDeletesMap(uid).notifications);
        const list = snap.docs
          .filter(d => !pendingDel.has(d.id))
          .map(d => ({ ...d.data(), id: d.id } as AppNotification));
        updateStat({ notifications: list.length });
        latestStateRef.current.notifications = list;
        setNotifications(list);
        saveStorageDebounced('doctor_tools_notifications', list, 0);
      }, (e) => {
        handleFirestoreError(e, OperationType.LIST, `users/${uid}/notifications`);
        setSyncStatus('error');
        setLastSyncError(e.message);
      })
    ];

    return () => {
      active = false;
      unsubs.forEach(unsub => {
        try { unsub(); } catch {}
      });
    };
  }, [canUseCloud, isStoreAdmin, syncSessionKey, syncedSessionKey, uid]);

  const lowStockThreshold = 10;
  const currentNotifications = useMemo(() => {
    const lowStockAlerts = inventory
      .filter(i => i.quantity <= lowStockThreshold)
      .map(i => ({
        id: `low-stock-${i.id}`,
        message: `تنبيه: صنف (${i.name}) قارب على الانتهاء. المتبقي: ${i.quantity}`,
        date: new Date().toISOString(),
        read: false
      }));
    
    return [...notifications, ...lowStockAlerts];
  }, [inventory, notifications]);

  const addInventoryItem = useCallback(async (item: Omit<InventoryItem, 'id'>): Promise<string> => {
    const cleanedItem = Object.fromEntries(
      Object.entries(item).map(([k, v]) => [k, v === undefined ? '' : v])
    ) as Omit<InventoryItem, 'id'>;
    
    const now = Date.now();
    const parsedDate = parseFlexibleDate(cleanedItem.date);
    const effectiveDate = (parsedDate ?? new Date(now)).toISOString();
    const effectiveCreatedAt = parsedDate && parsedDate.getTime() > 0 ? parsedDate.getTime() : now;
    const newRef = canUseCloud && uid ? doc(collection(db, 'users', uid, 'inventory')) : null;
    const newId = newRef ? newRef.id : makeLocalDocId('inv');

    const newItem: InventoryItem = {
      ...cleanedItem,
      date: effectiveDate,
      id: newId,
      createdAt: effectiveCreatedAt,
      updatedAt: now
    } as InventoryItem;

    const nextInv = [newItem, ...latestStateRef.current.inventory.filter(i => i.id !== newId)]
      .sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));
    latestStateRef.current.inventory = nextInv;
    setInventory(nextInv);
    saveStorageDebounced('doctor_tools_inventory', nextInv, 0);
    clearPendingDelete(uid, 'inventory', newId);
    markDirtyWrite(uid, 'inventory', newId);

    if (canUseCloud && uid && newRef) {
      const writePromise = safeFirestoreOperation(async () => {
        await setDoc(newRef, sanitizeInventoryPayload(uid, { ...cleanedItem, date: effectiveDate }, effectiveCreatedAt, now));
        clearDirtyWrite(uid, 'inventory', newId);
      }, `users/${uid}/inventory/${newId}`, OperationType.CREATE);
      pendingDocWritesRef.current.set(newId, writePromise);
      writePromise.finally(() => {
        if (pendingDocWritesRef.current.get(newId) === writePromise) {
          pendingDocWritesRef.current.delete(newId);
        }
      });
    }

    return newId;
  }, [canUseCloud, safeFirestoreOperation, uid]);
  
  const updateInventoryItem = useCallback(async (id: string, item: Omit<InventoryItem, 'id'>) => {
    const cleanedItem = Object.fromEntries(
      Object.entries(item).map(([k, v]) => [k, v === undefined ? '' : v])
    ) as Omit<InventoryItem, 'id'>;

    const now = Date.now();
    const existingItem = latestStateRef.current.inventory.find(inv => inv.id === id);
    const createdAt = existingItem?.createdAt || now;
    const parsedDate = parseFlexibleDate(cleanedItem.date);
    const effectiveDate = parsedDate ? parsedDate.toISOString() : (existingItem?.date || new Date(createdAt).toISOString());
    const finalPayload = { ...cleanedItem, date: effectiveDate };

    const nextInv = latestStateRef.current.inventory
      .map(inv => inv.id === id ? { ...inv, ...finalPayload, updatedAt: now } : inv)
      .sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));
    latestStateRef.current.inventory = nextInv;
    setInventory(nextInv);
    saveStorageDebounced('doctor_tools_inventory', nextInv, 0);
    markDirtyWrite(uid, 'inventory', id);

    if (canUseCloud && uid && isValidFirestoreId(id)) {
      const pendingDep = pendingDocWritesRef.current.get(id);
      safeFirestoreOperation(async () => {
        if (pendingDep) await pendingDep;
        await setDoc(doc(db, 'users', uid, 'inventory', id), sanitizeInventoryPayload(uid, finalPayload, createdAt, now), { merge: true });
        clearDirtyWrite(uid, 'inventory', id);
      }, `users/${uid}/inventory/${id}`, OperationType.UPDATE);
    }
  }, [canUseCloud, safeFirestoreOperation, uid]);
  
  const deleteInventoryItem = useCallback(async (id: string) => {
    const nextInv = latestStateRef.current.inventory.filter(inv => inv.id !== id);
    latestStateRef.current.inventory = nextInv;
    setInventory(nextInv);
    saveStorageDebounced('doctor_tools_inventory', nextInv, 0);
    markPendingDelete(uid, 'inventory', id);
    clearDirtyWrite(uid, 'inventory', id);

    if (canUseCloud && uid && isValidFirestoreId(id)) {
      const pendingDep = pendingDocWritesRef.current.get(id);
      await safeFirestoreOperation(async () => {
        if (pendingDep) await pendingDep;
        await deleteDoc(doc(db, 'users', uid, 'inventory', id));
        clearPendingDelete(uid, 'inventory', id);
      }, `users/${uid}/inventory/${id}`, OperationType.DELETE);
    }
  }, [canUseCloud, safeFirestoreOperation, uid]);

  const addCategory = useCallback(async (category: string) => {
    const catName = clampString(category.trim(), 100);
    if (!catName) return;
    if (latestStateRef.current.categories.includes(catName)) return;

    const now = Date.now();
    const newRef = canUseCloud && uid ? doc(collection(db, 'users', uid, 'categories')) : null;
    const newCatId = newRef ? newRef.id : makeLocalDocId('cat');

    const nextCats = [...latestStateRef.current.categories, catName];
    const nextCatDocs = latestStateRef.current.categoriesDocs.some(c => c.name === catName)
      ? latestStateRef.current.categoriesDocs
      : [...latestStateRef.current.categoriesDocs, { id: newCatId, name: catName, createdAt: now, updatedAt: now }];

    latestStateRef.current.categories = nextCats;
    latestStateRef.current.categoriesDocs = nextCatDocs;
    setCategories(nextCats);
    setCategoriesDocs(nextCatDocs);
    saveStorageDebounced('doctor_tools_categories', nextCats, 0);
    saveStorageDebounced('doctor_tools_categories_docs', nextCatDocs, 0);
    clearPendingDelete(uid, 'categories', newCatId);
    markDirtyWrite(uid, 'categories', newCatId);

    if (canUseCloud && uid && newRef) {
      const writePromise = safeFirestoreOperation(async () => {
        await setDoc(newRef, { ownerId: uid, name: catName, createdAt: now, updatedAt: now });
        clearDirtyWrite(uid, 'categories', newCatId);
      }, `users/${uid}/categories/${newCatId}`, OperationType.CREATE);
      pendingDocWritesRef.current.set(newCatId, writePromise);
      writePromise.finally(() => {
        if (pendingDocWritesRef.current.get(newCatId) === writePromise) {
          pendingDocWritesRef.current.delete(newCatId);
        }
      });
    }
  }, [canUseCloud, safeFirestoreOperation, uid]);
  
  const removeCategory = useCallback(async (categoryName: string) => {
    const cat = latestStateRef.current.categoriesDocs.find(c => c.name === categoryName);
    const nextCats = latestStateRef.current.categories.filter(c => c !== categoryName);
    const nextCatDocs = latestStateRef.current.categoriesDocs.filter(c => c.name !== categoryName);
    latestStateRef.current.categories = nextCats;
    latestStateRef.current.categoriesDocs = nextCatDocs;
    setCategories(nextCats);
    setCategoriesDocs(nextCatDocs);
    saveStorageDebounced('doctor_tools_categories', nextCats, 0);
    saveStorageDebounced('doctor_tools_categories_docs', nextCatDocs, 0);

    if (cat) {
      markPendingDelete(uid, 'categories', cat.id);
      clearDirtyWrite(uid, 'categories', cat.id);
    }

    if (canUseCloud && uid && cat && isValidFirestoreId(cat.id)) {
      const pendingDep = pendingDocWritesRef.current.get(cat.id);
      await safeFirestoreOperation(async () => {
        if (pendingDep) await pendingDep;
        await deleteDoc(doc(db, 'users', uid, 'categories', cat.id));
        clearPendingDelete(uid, 'categories', cat.id);
      }, `users/${uid}/categories/${cat.id}`, OperationType.DELETE);
    }
  }, [canUseCloud, safeFirestoreOperation, uid]);

  const addCustomer = useCallback(async (customer: Omit<Customer, 'id' | 'serialNumber'>): Promise<string> => {
    const serialNumber = getNextSequentialNumber(
      'CUST',
      latestStateRef.current.customers.map(c => c.serialNumber)
    );
    const now = Date.now();
    const parsedDate = parseFlexibleDate(customer.date);
    const effectiveDate = (parsedDate ?? new Date(now)).toISOString();
    const effectiveCreatedAt = parsedDate && parsedDate.getTime() > 0 ? parsedDate.getTime() : now;
    const newRef = canUseCloud && uid ? doc(collection(db, 'users', uid, 'customers')) : null;
    const newId = newRef ? newRef.id : makeLocalDocId('cust');

    const newCust: Customer = {
      ...customer,
      balance: roundMoney(safeNum(customer.balance, 0)),
      date: effectiveDate,
      id: newId,
      serialNumber,
      createdAt: effectiveCreatedAt,
      updatedAt: now
    };

    const nextCusts = [newCust, ...latestStateRef.current.customers.filter(c => c.id !== newId)]
      .sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));
    latestStateRef.current.customers = nextCusts;
    setCustomers(nextCusts);
    saveStorageDebounced('doctor_tools_customers', nextCusts, 0);
    clearPendingDelete(uid, 'customers', newId);
    markDirtyWrite(uid, 'customers', newId);

    if (canUseCloud && uid && newRef) {
      const writePromise = safeFirestoreOperation(async () => {
        await setDoc(newRef, sanitizeCustomerPayload(uid, newCust, serialNumber, effectiveCreatedAt, now));
        clearDirtyWrite(uid, 'customers', newId);
      }, `users/${uid}/customers/${newId}`, OperationType.CREATE);
      pendingDocWritesRef.current.set(newId, writePromise);
      writePromise.finally(() => {
        if (pendingDocWritesRef.current.get(newId) === writePromise) {
          pendingDocWritesRef.current.delete(newId);
        }
      });
    }

    return newId;
  }, [canUseCloud, safeFirestoreOperation, uid]);

  const updateCustomer = useCallback(async (id: string, customer: Omit<Customer, 'id' | 'serialNumber'>) => {
    const now = Date.now();
    const existingCust = latestStateRef.current.customers.find(c => c.id === id);
    const createdAt = existingCust?.createdAt || now;
    const serialNumber = existingCust?.serialNumber || 'CUST-1000';
    const parsedDate = parseFlexibleDate(customer.date);
    const effectiveDate = parsedDate ? parsedDate.toISOString() : (existingCust?.date || new Date(createdAt).toISOString());
    const finalPayload = {
      ...customer,
      balance: roundMoney(safeNum(customer.balance, 0)),
      date: effectiveDate,
    };

    const nextCusts = latestStateRef.current.customers
      .map(c => c.id === id ? { ...c, ...finalPayload, updatedAt: now } : c)
      .sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));
    latestStateRef.current.customers = nextCusts;
    setCustomers(nextCusts);
    saveStorageDebounced('doctor_tools_customers', nextCusts, 0);
    markDirtyWrite(uid, 'customers', id);

    if (canUseCloud && uid && isValidFirestoreId(id)) {
      await registerPendingWrite([id], () =>
        safeFirestoreOperation(async () => {
          await setDoc(doc(db, 'users', uid, 'customers', id), sanitizeCustomerPayload(uid, finalPayload, serialNumber, createdAt, now), { merge: true });
          clearDirtyWrite(uid, 'customers', id);
        }, `users/${uid}/customers/${id}`, OperationType.UPDATE)
      );
    }
  }, [canUseCloud, registerPendingWrite, safeFirestoreOperation, uid]);

  const reconcileCustomerBalance = useCallback(async (id: string, newBalance: number) => {
    const existingCust = latestStateRef.current.customers.find(c => c.id === id);
    if (!existingCust) return;

    const now = Date.now();
    const roundedBalance = roundMoney(safeNum(newBalance, 0));
    const nextCusts = latestStateRef.current.customers.map(c =>
      c.id === id ? { ...c, balance: roundedBalance, updatedAt: now } : c
    );
    latestStateRef.current.customers = nextCusts;
    setCustomers(nextCusts);
    saveStorageDebounced('doctor_tools_customers', nextCusts, 0);
    markDirtyWrite(uid, 'customers', id);

    if (canUseCloud && uid && isValidFirestoreId(id)) {
      await registerPendingWrite([id], () =>
        safeFirestoreOperation(async () => {
          const custRef = doc(db, 'users', uid, 'customers', id);
          try {
            await updateDoc(custRef, { balance: roundedBalance, updatedAt: now });
          } catch (err) {
            if (isFirestoreNotFoundError(err)) {
              await setDoc(
                custRef,
                sanitizeCustomerPayload(
                  uid,
                  {
                    name: existingCust.name,
                    phone: existingCust.phone,
                    balance: roundedBalance,
                    date: existingCust.date,
                  },
                  existingCust.serialNumber,
                  existingCust.createdAt || now,
                  now
                ),
                { merge: true }
              );
            } else {
              throw err;
            }
          }
          clearDirtyWrite(uid, 'customers', id);
        }, `users/${uid}/customers/${id}`, OperationType.UPDATE)
      );
    }
  }, [canUseCloud, registerPendingWrite, safeFirestoreOperation, uid]);

  // Safe one-time auto-repair specifically for customer "م/ اسلام صلاح" (CUST-2621) whose
  // verified pre-corruption statement has an opening balance of 0 (51,625 invoices - 42,000 payments = 9,625).
  // Never touches any other customer, invoice, or inventory item.
  useEffect(() => {
    const REPAIR_KEY = 'doctor_tools_repaired_cust_2621_v1';
    if (repairedCust2621Ref.current) return;
    try {
      if (localStorage.getItem(REPAIR_KEY) === 'done') {
        repairedCust2621Ref.current = true;
        return;
      }
    } catch {}

    if (isRestoringRef.current || isSyncingRef.current) return;
    if (canUseCloud && (!uid || syncedSessionKey !== syncSessionKey)) return;
    if (customers.length === 0 || invoices.length === 0) return;

    const normalizeArabicName = (val: string) =>
      String(val || '')
        .replace(/\s*\/\s*/g, '/')
        .replace(/[أإآ]/g, 'ا')
        .replace(/ة/g, 'ه')
        .replace(/ى/g, 'ي')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();

    const targetCustomer = customers.find(c => {
      const serial = String(c.serialNumber || '').trim().toUpperCase();
      const phoneDigits = String(c.phone || '').replace(/\D/g, '');
      const normName = normalizeArabicName(c.name || '');
      return (
        serial === 'CUST-2621' ||
        phoneDigits.endsWith('1120093893') ||
        normName === 'م/اسلام صلاح'
      );
    });

    if (!targetCustomer) return;

    const hisTxs = invoices.filter(inv => !inv.isQuote && inv.customerId === targetCustomer.id);
    const totalDebits = roundMoney(hisTxs.reduce((acc, inv) => acc + safeNum(inv.total, 0), 0));
    // Verify his complete invoice history (including SA-INV-1209 of 37,625) is loaded before updating
    if (hisTxs.length < 2 || totalDebits < 37625) return;

    const exactBalance = roundMoney(
      hisTxs.reduce((acc, inv) => acc + (safeNum(inv.total, 0) - safeNum(inv.paid, 0)), 0)
    );

    repairedCust2621Ref.current = true;
    try {
      localStorage.setItem(REPAIR_KEY, 'done');
    } catch {}

    if (Math.abs(roundMoney(safeNum(targetCustomer.balance, 0)) - exactBalance) > 0.005) {
      void reconcileCustomerBalance(targetCustomer.id, exactBalance);
    }
  }, [canUseCloud, customers, invoices, reconcileCustomerBalance, syncSessionKey, syncedSessionKey, uid]);

  const deleteCustomer = useCallback(async (id: string) => {
    const nextCusts = latestStateRef.current.customers.filter(c => c.id !== id);
    latestStateRef.current.customers = nextCusts;
    setCustomers(nextCusts);
    saveStorageDebounced('doctor_tools_customers', nextCusts, 0);
    markPendingDelete(uid, 'customers', id);
    clearDirtyWrite(uid, 'customers', id);

    if (canUseCloud && uid && isValidFirestoreId(id)) {
      const pendingDep = pendingDocWritesRef.current.get(id);
      await safeFirestoreOperation(async () => {
        if (pendingDep) await pendingDep;
        await deleteDoc(doc(db, 'users', uid, 'customers', id));
        clearPendingDelete(uid, 'customers', id);
      }, `users/${uid}/customers/${id}`, OperationType.DELETE);
    }
  }, [canUseCloud, safeFirestoreOperation, uid]);

  const addSupplier = useCallback(async (supplier: Omit<Supplier, 'id'>) => {
    const now = Date.now();
    const parsedDate = parseFlexibleDate(supplier.date);
    const effectiveDate = (parsedDate ?? new Date(now)).toISOString();
    const effectiveCreatedAt = parsedDate && parsedDate.getTime() > 0 ? parsedDate.getTime() : now;
    const newRef = canUseCloud && uid ? doc(collection(db, 'users', uid, 'suppliers')) : null;
    const newId = newRef ? newRef.id : makeLocalDocId('sup');

    const newSup: Supplier = {
      ...supplier,
      balance: roundMoney(safeNum(supplier.balance, 0)),
      date: effectiveDate,
      id: newId,
      createdAt: effectiveCreatedAt,
      updatedAt: now
    };

    const nextSups = [newSup, ...latestStateRef.current.suppliers.filter(s => s.id !== newId)]
      .sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));
    latestStateRef.current.suppliers = nextSups;
    setSuppliers(nextSups);
    saveStorageDebounced('doctor_tools_suppliers', nextSups, 0);
    clearPendingDelete(uid, 'suppliers', newId);
    markDirtyWrite(uid, 'suppliers', newId);

    if (canUseCloud && uid && newRef) {
      const writePromise = safeFirestoreOperation(async () => {
        await setDoc(newRef, sanitizeSupplierPayload(uid, newSup, effectiveCreatedAt, now));
        clearDirtyWrite(uid, 'suppliers', newId);
      }, `users/${uid}/suppliers/${newId}`, OperationType.CREATE);
      pendingDocWritesRef.current.set(newId, writePromise);
      writePromise.finally(() => {
        if (pendingDocWritesRef.current.get(newId) === writePromise) {
          pendingDocWritesRef.current.delete(newId);
        }
      });
    }
  }, [canUseCloud, safeFirestoreOperation, uid]);

  const updateSupplier = useCallback(async (id: string, supplier: Omit<Supplier, 'id'>) => {
    const now = Date.now();
    const existingSup = latestStateRef.current.suppliers.find(s => s.id === id);
    const createdAt = existingSup?.createdAt || now;
    const parsedDate = parseFlexibleDate(supplier.date);
    const effectiveDate = parsedDate ? parsedDate.toISOString() : (existingSup?.date || new Date(createdAt).toISOString());
    const finalPayload = {
      ...supplier,
      balance: roundMoney(safeNum(supplier.balance, 0)),
      date: effectiveDate,
    };

    const nextSups = latestStateRef.current.suppliers
      .map(s => s.id === id ? { ...s, ...finalPayload, updatedAt: now } : s)
      .sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));
    latestStateRef.current.suppliers = nextSups;
    setSuppliers(nextSups);
    saveStorageDebounced('doctor_tools_suppliers', nextSups, 0);
    markDirtyWrite(uid, 'suppliers', id);

    if (canUseCloud && uid && isValidFirestoreId(id)) {
      await registerPendingWrite([id], () =>
        safeFirestoreOperation(async () => {
          await setDoc(doc(db, 'users', uid, 'suppliers', id), sanitizeSupplierPayload(uid, finalPayload, createdAt, now), { merge: true });
          clearDirtyWrite(uid, 'suppliers', id);
        }, `users/${uid}/suppliers/${id}`, OperationType.UPDATE)
      );
    }
  }, [canUseCloud, registerPendingWrite, safeFirestoreOperation, uid]);

  const deleteSupplier = useCallback(async (id: string) => {
    const nextSups = latestStateRef.current.suppliers.filter(s => s.id !== id);
    latestStateRef.current.suppliers = nextSups;
    setSuppliers(nextSups);
    saveStorageDebounced('doctor_tools_suppliers', nextSups, 0);
    markPendingDelete(uid, 'suppliers', id);
    clearDirtyWrite(uid, 'suppliers', id);

    if (canUseCloud && uid && isValidFirestoreId(id)) {
      const pendingDep = pendingDocWritesRef.current.get(id);
      await safeFirestoreOperation(async () => {
        if (pendingDep) await pendingDep;
        await deleteDoc(doc(db, 'users', uid, 'suppliers', id));
        clearPendingDelete(uid, 'suppliers', id);
      }, `users/${uid}/suppliers/${id}`, OperationType.DELETE);
    }
  }, [canUseCloud, safeFirestoreOperation, uid]);

  const createInvoice = useCallback(async (invoice: Omit<Invoice, 'id' | 'invoiceNumber'>) => {
    const isQuote = invoice.isQuote || false;
    const currentInvoices = latestStateRef.current.invoices;
    const invoiceNumber = isQuote
      ? getNextSequentialNumber('QT', currentInvoices.map(i => i.invoiceNumber))
      : getNextSequentialNumber('INV', currentInvoices.map(i => i.invoiceNumber));
    
    const now = Date.now();
    const newRef = canUseCloud && uid ? doc(collection(db, 'users', uid, 'invoices')) : null;
    const newId = newRef ? newRef.id : makeLocalDocId('invdoc');

    const normalizedTotal = roundMoney(safeNum(invoice.total, 0));
    const normalizedPaid = isQuote ? 0 : roundMoney(safeNum(invoice.paid, 0));

    const newInv: Invoice = {
      ...invoice,
      total: normalizedTotal,
      paid: normalizedPaid,
      id: newId,
      invoiceNumber,
      createdAt: now,
      updatedAt: now
    };

    const nextInvoices = [newInv, ...currentInvoices].sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));
    latestStateRef.current.invoices = nextInvoices;
    setInvoices(nextInvoices);
    saveStorageDebounced('doctor_tools_invoices', nextInvoices, 0);
    clearPendingDelete(uid, 'invoices', newId);
    markDirtyWrite(uid, 'invoices', newId);

    const qtyUpdates = new Map<string, number>();
    let targetCustomerUpdate: { id: string; balance: number; delta: number } | null = null;

    if (!isQuote) {
      const soldByItemId = new Map<string, number>();
      for (const it of invoice.items) {
        if (!it.itemId) continue;
        soldByItemId.set(it.itemId, (soldByItemId.get(it.itemId) || 0) + safeNum(it.quantity, 0));
      }

      if (soldByItemId.size > 0) {
        const nextInv = latestStateRef.current.inventory.map(inv => {
          const soldQty = soldByItemId.get(inv.id);
          if (soldQty) {
            const newQty = roundMoney(inv.quantity - soldQty);
            qtyUpdates.set(inv.id, newQty);
            return { ...inv, quantity: newQty, updatedAt: now };
          }
          return inv;
        });
        latestStateRef.current.inventory = nextInv;
        setInventory(nextInv);
        saveStorageDebounced('doctor_tools_inventory', nextInv, 0);
        qtyUpdates.forEach((_q, itemId) => markDirtyWrite(uid, 'inventory', itemId));
      }

      const remaining = roundMoney(normalizedTotal - normalizedPaid);
      if (remaining !== 0 && invoice.customerId) {
        const nextCusts = latestStateRef.current.customers.map(c => {
          if (c.id === invoice.customerId) {
            const nextBal = roundMoney(c.balance + remaining);
            targetCustomerUpdate = { id: c.id, balance: nextBal, delta: remaining };
            return { ...c, balance: nextBal, updatedAt: now };
          }
          return c;
        });
        latestStateRef.current.customers = nextCusts;
        setCustomers(nextCusts);
        saveStorageDebounced('doctor_tools_customers', nextCusts, 0);
        if (targetCustomerUpdate) {
          markDirtyWrite(uid, 'customers', targetCustomerUpdate.id);
        }
      }
    }

    if (canUseCloud && uid && newRef) {
      const trackedIds = [
        newId,
        ...(targetCustomerUpdate ? [targetCustomerUpdate.id] : []),
        ...Array.from(qtyUpdates.keys()),
      ];

      await registerPendingWrite(trackedIds, () =>
        safeFirestoreOperation(async () => {
          const invPayload = sanitizeInvoicePayload(uid, newInv, invoiceNumber, now, now);
          const batch = writeBatch(db);
          batch.set(newRef, invPayload);
          
          if (!isQuote) {
            qtyUpdates.forEach((newQty, itemId) => {
              if (isValidFirestoreId(itemId)) {
                batch.update(doc(db, 'users', uid, 'inventory', itemId), { quantity: newQty, updatedAt: now });
              }
            });

            if (targetCustomerUpdate && isValidFirestoreId(targetCustomerUpdate.id)) {
              batch.update(doc(db, 'users', uid, 'customers', targetCustomerUpdate.id), {
                balance: increment(targetCustomerUpdate.delta),
                updatedAt: now
              });
            }
          }
          
          try {
            await batch.commit();
          } catch (err) {
            if (!isFirestoreNotFoundError(err)) throw err;
            // Fallback if any inventory or customer doc was missing remotely so invoice & customer balance never roll back
            await setDoc(newRef, invPayload);
            if (!isQuote) {
              if (targetCustomerUpdate && isValidFirestoreId(targetCustomerUpdate.id)) {
                const custRef = doc(db, 'users', uid, 'customers', targetCustomerUpdate.id);
                try {
                  await updateDoc(custRef, { balance: increment(targetCustomerUpdate.delta), updatedAt: now });
                } catch (custErr) {
                  if (isFirestoreNotFoundError(custErr)) {
                    const localCust = latestStateRef.current.customers.find(c => c.id === targetCustomerUpdate!.id);
                    if (localCust) {
                      await setDoc(custRef, sanitizeCustomerPayload(uid, localCust, localCust.serialNumber, localCust.createdAt || now, now), { merge: true });
                    }
                  } else {
                    throw custErr;
                  }
                }
              }
              for (const [itemId, newQty] of qtyUpdates.entries()) {
                if (isValidFirestoreId(itemId)) {
                  try {
                    await updateDoc(doc(db, 'users', uid, 'inventory', itemId), { quantity: newQty, updatedAt: now });
                  } catch (itemErr) {
                    if (!isFirestoreNotFoundError(itemErr)) throw itemErr;
                  }
                }
              }
            }
          }
          clearDirtyWrite(uid, 'invoices', newId);
          qtyUpdates.forEach((_q, itemId) => clearDirtyWrite(uid, 'inventory', itemId));
          if (targetCustomerUpdate) clearDirtyWrite(uid, 'customers', targetCustomerUpdate.id);
        }, `users/${uid}/invoices/${newId}`, OperationType.CREATE)
      );
    }
  }, [canUseCloud, registerPendingWrite, safeFirestoreOperation, uid]);

  const updateInvoice = useCallback(async (id: string, invoice: Omit<Invoice, 'id' | 'invoiceNumber'>) => {
    const existingInvoice = latestStateRef.current.invoices.find(inv => inv.id === id);
    if (!existingInvoice) return;

    const now = Date.now();
    const wasQuote = existingInvoice.isQuote || false;
    const isQuote = invoice.isQuote || false;
    const normalizedTotal = roundMoney(safeNum(invoice.total, 0));
    const normalizedPaid = isQuote ? 0 : roundMoney(Math.max(0, safeNum(invoice.paid, 0)));
    const normalizedCustomerId = isQuote ? '' : (invoice.customerId || '');

    // Upgrade invoiceNumber prefix when converting between Quote (QT-) and Sales Invoice (INV-)
    let nextInvoiceNumber = existingInvoice.invoiceNumber;
    const existingUpper = String(existingInvoice.invoiceNumber || '').trim().toUpperCase();
    if (wasQuote && !isQuote && (!existingUpper || existingUpper.startsWith('QT-'))) {
      nextInvoiceNumber = getNextSequentialNumber(
        'INV',
        latestStateRef.current.invoices.map(i => i.invoiceNumber)
      );
    } else if (!wasQuote && isQuote && (!existingUpper || existingUpper.startsWith('INV-'))) {
      nextInvoiceNumber = getNextSequentialNumber(
        'QT',
        latestStateRef.current.invoices.map(i => i.invoiceNumber)
      );
    }

    const updatedInvPayload: Omit<Invoice, 'id'> = {
      ...invoice,
      invoiceNumber: nextInvoiceNumber,
      isQuote,
      customerId: normalizedCustomerId,
      customCustomerName: isQuote ? invoice.customCustomerName : undefined,
      total: normalizedTotal,
      paid: normalizedPaid,
    };

    const nextInvoices = latestStateRef.current.invoices
      .map(inv => inv.id === id ? { ...inv, ...updatedInvPayload, updatedAt: now } : inv)
      .sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));
    latestStateRef.current.invoices = nextInvoices;
    setInvoices(nextInvoices);
    saveStorageDebounced('doctor_tools_invoices', nextInvoices, 0);
    markDirtyWrite(uid, 'invoices', id);

    // Aggregate stock deltas across quote <-> invoice transitions and duplicate item lines
    const stockDeltaByItemId = new Map<string, number>();
    if (!wasQuote) {
      for (const oldItem of existingInvoice.items) {
        if (!oldItem.itemId) continue;
        stockDeltaByItemId.set(oldItem.itemId, (stockDeltaByItemId.get(oldItem.itemId) || 0) + safeNum(oldItem.quantity, 0));
      }
    }
    if (!isQuote) {
      for (const newItem of invoice.items) {
        if (!newItem.itemId) continue;
        stockDeltaByItemId.set(newItem.itemId, (stockDeltaByItemId.get(newItem.itemId) || 0) - safeNum(newItem.quantity, 0));
      }
    }

    const qtyUpdates = new Map<string, number>();
    if (stockDeltaByItemId.size > 0) {
      const nextInv = latestStateRef.current.inventory.map(inv => {
        const delta = stockDeltaByItemId.get(inv.id);
        if (delta && delta !== 0) {
          const newQty = roundMoney(inv.quantity + delta);
          qtyUpdates.set(inv.id, newQty);
          return { ...inv, quantity: newQty, updatedAt: now };
        }
        return inv;
      });
      if (qtyUpdates.size > 0) {
        latestStateRef.current.inventory = nextInv;
        setInventory(nextInv);
        saveStorageDebounced('doctor_tools_inventory', nextInv, 0);
        qtyUpdates.forEach((_q, itemId) => markDirtyWrite(uid, 'inventory', itemId));
      }
    }

    // Aggregate customer balance deltas across quote <-> invoice transitions and customer changes
    const oldRemaining = wasQuote ? 0 : roundMoney(safeNum(existingInvoice.total, 0) - safeNum(existingInvoice.paid, 0));
    const newRemaining = isQuote ? 0 : roundMoney(normalizedTotal - normalizedPaid);
    const custDeltaById = new Map<string, number>();
    if (!wasQuote && existingInvoice.customerId && oldRemaining !== 0) {
      custDeltaById.set(existingInvoice.customerId, roundMoney((custDeltaById.get(existingInvoice.customerId) || 0) - oldRemaining));
    }
    if (!isQuote && normalizedCustomerId && newRemaining !== 0) {
      custDeltaById.set(normalizedCustomerId, roundMoney((custDeltaById.get(normalizedCustomerId) || 0) + newRemaining));
    }

    const custBalanceUpdates = new Map<string, { balance: number; delta: number }>();
    if (custDeltaById.size > 0) {
      const nextCusts = latestStateRef.current.customers.map(c => {
        const delta = custDeltaById.get(c.id);
        if (delta && delta !== 0) {
          const nextBal = roundMoney(c.balance + delta);
          custBalanceUpdates.set(c.id, { balance: nextBal, delta });
          return { ...c, balance: nextBal, updatedAt: now };
        }
        return c;
      });
      if (custBalanceUpdates.size > 0) {
        latestStateRef.current.customers = nextCusts;
        setCustomers(nextCusts);
        saveStorageDebounced('doctor_tools_customers', nextCusts, 0);
        custBalanceUpdates.forEach((_b, custId) => markDirtyWrite(uid, 'customers', custId));
      }
    }

    if (canUseCloud && uid && isValidFirestoreId(id)) {
      const trackedIds = [
        id,
        ...Array.from(custBalanceUpdates.keys()),
        ...Array.from(qtyUpdates.keys()),
      ];

      await registerPendingWrite(trackedIds, () =>
        safeFirestoreOperation(async () => {
          const createdAt = existingInvoice.createdAt || now;
          const invRef = doc(db, 'users', uid, 'invoices', id);
          const invPayload = sanitizeInvoicePayload(uid, updatedInvPayload, nextInvoiceNumber, createdAt, now);
          const batch = writeBatch(db);
          batch.set(invRef, invPayload, { merge: true });

          qtyUpdates.forEach((newQty, itemId) => {
            if (isValidFirestoreId(itemId)) {
              batch.update(doc(db, 'users', uid, 'inventory', itemId), { quantity: newQty, updatedAt: now });
            }
          });

          custBalanceUpdates.forEach((upd, custId) => {
            if (isValidFirestoreId(custId)) {
              batch.update(doc(db, 'users', uid, 'customers', custId), { balance: increment(upd.delta), updatedAt: now });
            }
          });

          try {
            await batch.commit();
          } catch (err) {
            if (!isFirestoreNotFoundError(err)) throw err;
            await setDoc(invRef, invPayload, { merge: true });
            for (const [custId, upd] of custBalanceUpdates.entries()) {
              if (isValidFirestoreId(custId)) {
                const custRef = doc(db, 'users', uid, 'customers', custId);
                try {
                  await updateDoc(custRef, { balance: increment(upd.delta), updatedAt: now });
                } catch (custErr) {
                  if (isFirestoreNotFoundError(custErr)) {
                    const localCust = latestStateRef.current.customers.find(c => c.id === custId);
                    if (localCust) {
                      await setDoc(custRef, sanitizeCustomerPayload(uid, localCust, localCust.serialNumber, localCust.createdAt || now, now), { merge: true });
                    }
                  } else {
                    throw custErr;
                  }
                }
              }
            }
            for (const [itemId, newQty] of qtyUpdates.entries()) {
              if (isValidFirestoreId(itemId)) {
                try {
                  await updateDoc(doc(db, 'users', uid, 'inventory', itemId), { quantity: newQty, updatedAt: now });
                } catch (itemErr) {
                  if (!isFirestoreNotFoundError(itemErr)) throw itemErr;
                }
              }
            }
          }
          clearDirtyWrite(uid, 'invoices', id);
          qtyUpdates.forEach((_q, itemId) => clearDirtyWrite(uid, 'inventory', itemId));
          custBalanceUpdates.forEach((_b, custId) => clearDirtyWrite(uid, 'customers', custId));
        }, `users/${uid}/invoices/${id}`, OperationType.UPDATE)
      );
    }
  }, [canUseCloud, registerPendingWrite, safeFirestoreOperation, uid]);

  const deleteInvoice = useCallback(async (id: string) => {
    const invToDelete = latestStateRef.current.invoices.find(inv => inv.id === id);
    if (!invToDelete) return;

    const now = Date.now();
    const nextInvoices = latestStateRef.current.invoices.filter(inv => inv.id !== id);
    latestStateRef.current.invoices = nextInvoices;
    setInvoices(nextInvoices);
    saveStorageDebounced('doctor_tools_invoices', nextInvoices, 0);
    markPendingDelete(uid, 'invoices', id);
    clearDirtyWrite(uid, 'invoices', id);

    const qtyUpdates = new Map<string, number>();
    let targetCustomerUpdate: { id: string; balance: number; delta: number } | null = null;

    if (!invToDelete.isQuote) {
      const soldByItemId = new Map<string, number>();
      for (const it of invToDelete.items) {
        if (!it.itemId) continue;
        soldByItemId.set(it.itemId, (soldByItemId.get(it.itemId) || 0) + safeNum(it.quantity, 0));
      }

      if (soldByItemId.size > 0) {
        const nextInv = latestStateRef.current.inventory.map(inv => {
          const soldQty = soldByItemId.get(inv.id);
          if (soldQty) {
            const newQty = roundMoney(inv.quantity + soldQty);
            qtyUpdates.set(inv.id, newQty);
            return { ...inv, quantity: newQty, updatedAt: now };
          }
          return inv;
        });
        latestStateRef.current.inventory = nextInv;
        setInventory(nextInv);
        saveStorageDebounced('doctor_tools_inventory', nextInv, 0);
        qtyUpdates.forEach((_q, itemId) => markDirtyWrite(uid, 'inventory', itemId));
      }

      const remaining = roundMoney(safeNum(invToDelete.total, 0) - safeNum(invToDelete.paid, 0));
      if (remaining !== 0 && invToDelete.customerId) {
        const delta = roundMoney(-remaining);
        const nextCusts = latestStateRef.current.customers.map(c => {
          if (c.id === invToDelete.customerId) {
            const nextBal = roundMoney(c.balance + delta);
            targetCustomerUpdate = { id: c.id, balance: nextBal, delta };
            return { ...c, balance: nextBal, updatedAt: now };
          }
          return c;
        });
        latestStateRef.current.customers = nextCusts;
        setCustomers(nextCusts);
        saveStorageDebounced('doctor_tools_customers', nextCusts, 0);
        if (targetCustomerUpdate) {
          markDirtyWrite(uid, 'customers', targetCustomerUpdate.id);
        }
      }
    }

    if (canUseCloud && uid && isValidFirestoreId(id)) {
      const trackedIds = [
        id,
        ...(targetCustomerUpdate ? [targetCustomerUpdate.id] : []),
        ...Array.from(qtyUpdates.keys()),
      ];

      await registerPendingWrite(trackedIds, () =>
        safeFirestoreOperation(async () => {
          const invRef = doc(db, 'users', uid, 'invoices', id);
          const batch = writeBatch(db);
          batch.delete(invRef);

          if (!invToDelete.isQuote) {
            qtyUpdates.forEach((newQty, itemId) => {
              if (isValidFirestoreId(itemId)) {
                batch.update(doc(db, 'users', uid, 'inventory', itemId), { quantity: newQty, updatedAt: now });
              }
            });

            if (targetCustomerUpdate && isValidFirestoreId(targetCustomerUpdate.id)) {
              batch.update(doc(db, 'users', uid, 'customers', targetCustomerUpdate.id), {
                balance: increment(targetCustomerUpdate.delta),
                updatedAt: now
              });
            }
          }

          try {
            await batch.commit();
          } catch (err) {
            if (!isFirestoreNotFoundError(err)) throw err;
            await deleteDoc(invRef);
            if (!invToDelete.isQuote) {
              if (targetCustomerUpdate && isValidFirestoreId(targetCustomerUpdate.id)) {
                const custRef = doc(db, 'users', uid, 'customers', targetCustomerUpdate.id);
                try {
                  await updateDoc(custRef, { balance: increment(targetCustomerUpdate.delta), updatedAt: now });
                } catch (custErr) {
                  if (!isFirestoreNotFoundError(custErr)) throw custErr;
                }
              }
              for (const [itemId, newQty] of qtyUpdates.entries()) {
                if (isValidFirestoreId(itemId)) {
                  try {
                    await updateDoc(doc(db, 'users', uid, 'inventory', itemId), { quantity: newQty, updatedAt: now });
                  } catch (itemErr) {
                    if (!isFirestoreNotFoundError(itemErr)) throw itemErr;
                  }
                }
              }
            }
          }
          clearPendingDelete(uid, 'invoices', id);
          qtyUpdates.forEach((_q, itemId) => clearDirtyWrite(uid, 'inventory', itemId));
          if (targetCustomerUpdate) clearDirtyWrite(uid, 'customers', targetCustomerUpdate.id);
        }, `users/${uid}/invoices/${id}`, OperationType.DELETE)
      );
    }
  }, [canUseCloud, registerPendingWrite, safeFirestoreOperation, uid]);

  const createPurchase = useCallback(async (purchase: Omit<PurchaseOrder, 'id'>) => {
    const now = Date.now();
    const newRef = canUseCloud && uid ? doc(collection(db, 'users', uid, 'purchases')) : null;
    const newId = newRef ? newRef.id : makeLocalDocId('pur');

    const normalizedTotal = roundMoney(safeNum(purchase.total, 0));
    const normalizedPaid = roundMoney(safeNum(purchase.paid, 0));

    const newPur: PurchaseOrder = {
      ...purchase,
      total: normalizedTotal,
      paid: normalizedPaid,
      id: newId,
      createdAt: now,
      updatedAt: now
    };

    const nextPurchases = [newPur, ...latestStateRef.current.purchases].sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));
    latestStateRef.current.purchases = nextPurchases;
    setPurchases(nextPurchases);
    saveStorageDebounced('doctor_tools_purchases', nextPurchases, 0);
    clearPendingDelete(uid, 'purchases', newId);
    markDirtyWrite(uid, 'purchases', newId);

    const purchasedByItemId = new Map<string, { qty: number; price: number }>();
    for (const it of purchase.items) {
      if (!it.itemId) continue;
      const existing = purchasedByItemId.get(it.itemId);
      purchasedByItemId.set(it.itemId, {
        qty: (existing?.qty || 0) + safeNum(it.quantity, 0),
        price: safeNum(it.price, 0),
      });
    }

    const invUpdates = new Map<string, { quantity: number; purchasePrice: number }>();
    if (purchasedByItemId.size > 0) {
      const nextInv = latestStateRef.current.inventory.map(inv => {
        const purItem = purchasedByItemId.get(inv.id);
        if (purItem) {
          const newQty = roundMoney(inv.quantity + purItem.qty);
          invUpdates.set(inv.id, { quantity: newQty, purchasePrice: purItem.price });
          return { ...inv, quantity: newQty, purchasePrice: purItem.price, updatedAt: now };
        }
        return inv;
      });
      latestStateRef.current.inventory = nextInv;
      setInventory(nextInv);
      saveStorageDebounced('doctor_tools_inventory', nextInv, 0);
      invUpdates.forEach((_u, itemId) => markDirtyWrite(uid, 'inventory', itemId));
    }

    const remaining = roundMoney(normalizedTotal - normalizedPaid);
    let targetSupplierUpdate: { id: string; balance: number; delta: number } | null = null;
    if (remaining !== 0 && purchase.supplierId) {
      const nextSups = latestStateRef.current.suppliers.map(s => {
        if (s.id === purchase.supplierId) {
          const nextBal = roundMoney(s.balance + remaining);
          targetSupplierUpdate = { id: s.id, balance: nextBal, delta: remaining };
          return { ...s, balance: nextBal, updatedAt: now };
        }
        return s;
      });
      latestStateRef.current.suppliers = nextSups;
      setSuppliers(nextSups);
      saveStorageDebounced('doctor_tools_suppliers', nextSups, 0);
      if (targetSupplierUpdate) {
        markDirtyWrite(uid, 'suppliers', targetSupplierUpdate.id);
      }
    }

    if (canUseCloud && uid && newRef) {
      const trackedIds = [
        newId,
        ...(targetSupplierUpdate ? [targetSupplierUpdate.id] : []),
        ...Array.from(invUpdates.keys()),
      ];

      await registerPendingWrite(trackedIds, () =>
        safeFirestoreOperation(async () => {
          const purPayload = sanitizePurchasePayload(uid, newPur, now, now);
          const batch = writeBatch(db);
          batch.set(newRef, purPayload);
          
          invUpdates.forEach((upd, itemId) => {
            if (isValidFirestoreId(itemId)) {
              batch.update(doc(db, 'users', uid, 'inventory', itemId), {
                quantity: upd.quantity,
                purchasePrice: upd.purchasePrice,
                updatedAt: now
              });
            }
          });

          if (targetSupplierUpdate && isValidFirestoreId(targetSupplierUpdate.id)) {
            batch.update(doc(db, 'users', uid, 'suppliers', targetSupplierUpdate.id), {
              balance: increment(targetSupplierUpdate.delta),
              updatedAt: now
            });
          }
          
          try {
            await batch.commit();
          } catch (err) {
            if (!isFirestoreNotFoundError(err)) throw err;
            await setDoc(newRef, purPayload);
            if (targetSupplierUpdate && isValidFirestoreId(targetSupplierUpdate.id)) {
              const supRef = doc(db, 'users', uid, 'suppliers', targetSupplierUpdate.id);
              try {
                await updateDoc(supRef, { balance: increment(targetSupplierUpdate.delta), updatedAt: now });
              } catch (supErr) {
                if (isFirestoreNotFoundError(supErr)) {
                  const localSup = latestStateRef.current.suppliers.find(s => s.id === targetSupplierUpdate!.id);
                  if (localSup) {
                    await setDoc(supRef, sanitizeSupplierPayload(uid, localSup, localSup.createdAt || now, now), { merge: true });
                  }
                } else {
                  throw supErr;
                }
              }
            }
            for (const [itemId, upd] of invUpdates.entries()) {
              if (isValidFirestoreId(itemId)) {
                try {
                  await updateDoc(doc(db, 'users', uid, 'inventory', itemId), {
                    quantity: upd.quantity,
                    purchasePrice: upd.purchasePrice,
                    updatedAt: now
                  });
                } catch (itemErr) {
                  if (!isFirestoreNotFoundError(itemErr)) throw itemErr;
                }
              }
            }
          }
          clearDirtyWrite(uid, 'purchases', newId);
          invUpdates.forEach((_u, itemId) => clearDirtyWrite(uid, 'inventory', itemId));
          if (targetSupplierUpdate) clearDirtyWrite(uid, 'suppliers', targetSupplierUpdate.id);
        }, `users/${uid}/purchases/${newId}`, OperationType.CREATE)
      );
    }
  }, [canUseCloud, registerPendingWrite, safeFirestoreOperation, uid]);

  const recordCustomerPayment = useCallback(async (customerId: string, amount: number, customDate?: string) => {
    const cleanAmount = roundMoney(safeNum(amount, 0));
    if (cleanAmount <= 0) return;
    const now = Date.now();
    const parsedDate = parseFlexibleDate(customDate);
    const effectiveDate = (parsedDate ?? new Date(now)).toISOString();
    const currentInvoices = latestStateRef.current.invoices;
    const invoiceNumber = getNextSequentialNumber('PAY', currentInvoices.map(i => i.invoiceNumber));
    const newRef = canUseCloud && uid ? doc(collection(db, 'users', uid, 'invoices')) : null;
    const newId = newRef ? newRef.id : makeLocalDocId('pay');

    const newPayInv: Invoice = {
      id: newId,
      invoiceNumber,
      date: effectiveDate,
      customerId,
      items: [],
      total: 0,
      paid: cleanAmount,
      createdAt: now,
      updatedAt: now
    };

    const nextInvoices = [newPayInv, ...currentInvoices].sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));
    latestStateRef.current.invoices = nextInvoices;
    setInvoices(nextInvoices);
    saveStorageDebounced('doctor_tools_invoices', nextInvoices, 0);
    clearPendingDelete(uid, 'invoices', newId);
    markDirtyWrite(uid, 'invoices', newId);

    const delta = roundMoney(-cleanAmount);
    let targetCustomerUpdate: { id: string; balance: number; delta: number } | null = null;
    const nextCusts = latestStateRef.current.customers.map(c => {
      if (c.id === customerId) {
        const nextBal = roundMoney(c.balance + delta);
        targetCustomerUpdate = { id: c.id, balance: nextBal, delta };
        return { ...c, balance: nextBal, updatedAt: now };
      }
      return c;
    });
    latestStateRef.current.customers = nextCusts;
    setCustomers(nextCusts);
    saveStorageDebounced('doctor_tools_customers', nextCusts, 0);
    if (targetCustomerUpdate) {
      markDirtyWrite(uid, 'customers', targetCustomerUpdate.id);
    }

    if (canUseCloud && uid && newRef) {
      const trackedIds = [newId, ...(targetCustomerUpdate ? [targetCustomerUpdate.id] : [])];
      await registerPendingWrite(trackedIds, () =>
        safeFirestoreOperation(async () => {
          const payPayload = sanitizeInvoicePayload(uid, newPayInv, invoiceNumber, now, now);
          const batch = writeBatch(db);
          batch.set(newRef, payPayload);

          if (targetCustomerUpdate && isValidFirestoreId(targetCustomerUpdate.id)) {
            batch.update(doc(db, 'users', uid, 'customers', targetCustomerUpdate.id), {
              balance: increment(targetCustomerUpdate.delta),
              updatedAt: now
            });
          }

          try {
            await batch.commit();
          } catch (err) {
            if (!isFirestoreNotFoundError(err)) throw err;
            await setDoc(newRef, payPayload);
            if (targetCustomerUpdate && isValidFirestoreId(targetCustomerUpdate.id)) {
              const custRef = doc(db, 'users', uid, 'customers', targetCustomerUpdate.id);
              try {
                await updateDoc(custRef, { balance: increment(targetCustomerUpdate.delta), updatedAt: now });
              } catch (custErr) {
                if (isFirestoreNotFoundError(custErr)) {
                  const localCust = latestStateRef.current.customers.find(c => c.id === targetCustomerUpdate!.id);
                  if (localCust) {
                    await setDoc(custRef, sanitizeCustomerPayload(uid, localCust, localCust.serialNumber, localCust.createdAt || now, now), { merge: true });
                  }
                } else {
                  throw custErr;
                }
              }
            }
          }
          clearDirtyWrite(uid, 'invoices', newId);
          if (targetCustomerUpdate) clearDirtyWrite(uid, 'customers', targetCustomerUpdate.id);
        }, `users/${uid}/invoices/${newId}`, OperationType.CREATE)
      );
    }

    return newId;
  }, [canUseCloud, registerPendingWrite, safeFirestoreOperation, uid]);

  const recordSupplierPayment = useCallback(async (supplierId: string, amount: number, customDate?: string) => {
    const cleanAmount = roundMoney(safeNum(amount, 0));
    if (cleanAmount <= 0) return;
    const now = Date.now();
    const parsedDate = parseFlexibleDate(customDate);
    const effectiveDate = (parsedDate ?? new Date(now)).toISOString();
    const newRef = canUseCloud && uid ? doc(collection(db, 'users', uid, 'purchases')) : null;
    const newId = newRef ? newRef.id : makeLocalDocId('spay');

    const newPayPur: PurchaseOrder = {
      id: newId,
      date: effectiveDate,
      supplierId,
      items: [],
      total: 0,
      paid: cleanAmount,
      createdAt: now,
      updatedAt: now
    };

    const nextPurchases = [newPayPur, ...latestStateRef.current.purchases].sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));
    latestStateRef.current.purchases = nextPurchases;
    setPurchases(nextPurchases);
    saveStorageDebounced('doctor_tools_purchases', nextPurchases, 0);
    clearPendingDelete(uid, 'purchases', newId);
    markDirtyWrite(uid, 'purchases', newId);

    const delta = roundMoney(-cleanAmount);
    let targetSupplierUpdate: { id: string; balance: number; delta: number } | null = null;
    const nextSups = latestStateRef.current.suppliers.map(s => {
      if (s.id === supplierId) {
        const nextBal = roundMoney(s.balance + delta);
        targetSupplierUpdate = { id: s.id, balance: nextBal, delta };
        return { ...s, balance: nextBal, updatedAt: now };
      }
      return s;
    });
    latestStateRef.current.suppliers = nextSups;
    setSuppliers(nextSups);
    saveStorageDebounced('doctor_tools_suppliers', nextSups, 0);
    if (targetSupplierUpdate) {
      markDirtyWrite(uid, 'suppliers', targetSupplierUpdate.id);
    }

    if (canUseCloud && uid && newRef) {
      const trackedIds = [newId, ...(targetSupplierUpdate ? [targetSupplierUpdate.id] : [])];
      await registerPendingWrite(trackedIds, () =>
        safeFirestoreOperation(async () => {
          const payPayload = sanitizePurchasePayload(uid, newPayPur, now, now);
          const batch = writeBatch(db);
          batch.set(newRef, payPayload);

          if (targetSupplierUpdate && isValidFirestoreId(targetSupplierUpdate.id)) {
            batch.update(doc(db, 'users', uid, 'suppliers', targetSupplierUpdate.id), {
              balance: increment(targetSupplierUpdate.delta),
              updatedAt: now
            });
          }

          try {
            await batch.commit();
          } catch (err) {
            if (!isFirestoreNotFoundError(err)) throw err;
            await setDoc(newRef, payPayload);
            if (targetSupplierUpdate && isValidFirestoreId(targetSupplierUpdate.id)) {
              const supRef = doc(db, 'users', uid, 'suppliers', targetSupplierUpdate.id);
              try {
                await updateDoc(supRef, { balance: increment(targetSupplierUpdate.delta), updatedAt: now });
              } catch (supErr) {
                if (isFirestoreNotFoundError(supErr)) {
                  const localSup = latestStateRef.current.suppliers.find(s => s.id === targetSupplierUpdate!.id);
                  if (localSup) {
                    await setDoc(supRef, sanitizeSupplierPayload(uid, localSup, localSup.createdAt || now, now), { merge: true });
                  }
                } else {
                  throw supErr;
                }
              }
            }
          }
          clearDirtyWrite(uid, 'purchases', newId);
          if (targetSupplierUpdate) clearDirtyWrite(uid, 'suppliers', targetSupplierUpdate.id);
        }, `users/${uid}/purchases/${newId}`, OperationType.CREATE)
      );
    }
  }, [canUseCloud, registerPendingWrite, safeFirestoreOperation, uid]);

  const markAllNotificationsRead = useCallback(async () => {
    const now = Date.now();
    setNotifications(prev => prev.map(n => ({ ...n, read: true, updatedAt: now })));

    if (canUseCloud && uid) {
      safeFirestoreOperation(async () => {
        const batch = writeBatch(db);
        let updated = 0;
        notifications.forEach(n => {
          if (!n.read && updated < 500 && isValidFirestoreId(n.id)) {
            batch.update(doc(db, 'users', uid, 'notifications', n.id), { read: true, updatedAt: now });
            updated++;
          }
        });
        if (updated > 0) await batch.commit();
      }, `users/${uid}/notifications`, OperationType.UPDATE);
    }
  }, [canUseCloud, notifications, uid]);

  const updateBusinessProfile = useCallback(async (profile: BusinessProfile) => {
    const now = Date.now();
    const localCreatedAt = businessProfile.createdAt || profile.createdAt || now;
    const localProfile: BusinessProfile = {
      name: clampNonEmptyString(profile.name, 100, 'Doctor Tools'),
      phone: clampString(profile.phone, 50, ''),
      address: clampString(profile.address, 200, 'القاهرة، مصر'),
      description: clampString(profile.description, 500, 'نظام متكامل لإدارة قطع غيار السيارات والعدد والأدوات'),
      logo: profile.logo || null,
      createdAt: localCreatedAt,
      updatedAt: now
    };

    setBusinessProfile(localProfile);

    if (canUseCloud && uid) {
      safeFirestoreOperation(async () => {
        const profileRef = doc(db, 'users', uid, 'profile', 'businessProfile');
        const existingSnap = await getDoc(profileRef);
        const createdAt = existingSnap.exists()
          ? safeTimestamp(existingSnap.data().createdAt, localCreatedAt)
          : localCreatedAt;
        await setDoc(profileRef, sanitizeProfilePayload(uid, localProfile, createdAt, now));
      }, `users/${uid}/profile/businessProfile`, OperationType.WRITE);
    }
  }, [businessProfile.createdAt, canUseCloud, uid]);

  const exportFullBackup = useCallback(
    (options?: { includePassword?: boolean }): FullSystemBackup => {
      let currentTheme: 'light' | 'dark' | 'system' | undefined;
      let currentPassword: string | undefined;
      try {
        const savedTheme = localStorage.getItem('autoserv_theme');
        if (savedTheme === 'light' || savedTheme === 'dark' || savedTheme === 'system') {
          currentTheme = savedTheme;
        }
        if (options?.includePassword) {
          currentPassword = localStorage.getItem('autoserv_password') || 'admin';
        }
      } catch {}

      const backup = buildFullSystemBackup({
        businessProfile,
        categories,
        categoriesDocs,
        inventory,
        customers,
        suppliers,
        invoices,
        purchases,
        notifications,
        theme: currentTheme,
        authPassword: currentPassword,
      });

      try {
        localStorage.setItem('doctor_tools_last_backup_at', backup.exportedAt);
      } catch {}

      return backup;
    },
    [businessProfile, categories, categoriesDocs, inventory, customers, suppliers, invoices, purchases, notifications]
  );

  const restoreFullBackup = useCallback(
    async (
      backup: FullSystemBackup,
      mode: 'replace' | 'merge',
      options?: { restorePassword?: boolean }
    ): Promise<{
      success: boolean;
      cloudSynced: boolean;
      cloudError?: string;
      counts: BackupSummary;
    }> => {
      isRestoringRef.current = true;
      setSyncStatus('syncing');

      const mergeById = <T extends { id: string }>(existing: T[], incoming: T[]): T[] => {
        const map = new Map<string, T>();
        existing.forEach((item) => map.set(item.id, item));
        incoming.forEach((item) => map.set(item.id, item));
        return Array.from(map.values());
      };

      const incoming = backup.data;

      // Compute target datasets
      const finalCatsDocs = (() => {
        if (mode === 'replace') return incoming.categoriesDocs;
        const map = new Map<string, Category & { createdAt?: number; updatedAt?: number }>();
        categoriesDocs.forEach((c) => map.set(c.name, c));
        incoming.categoriesDocs.forEach((c) => {
          if (!map.has(c.name)) map.set(c.name, c);
        });
        return Array.from(map.values());
      })();
      const finalCategories = finalCatsDocs.map((c) => c.name);

      const finalInventory = (
        mode === 'replace' ? incoming.inventory : mergeById(inventory, incoming.inventory)
      ).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

      const finalCustomers = (
        mode === 'replace' ? incoming.customers : mergeById(customers, incoming.customers)
      ).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

      const finalSuppliers = (
        mode === 'replace' ? incoming.suppliers : mergeById(suppliers, incoming.suppliers)
      ).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

      const finalInvoices = (
        mode === 'replace' ? incoming.invoices : mergeById(invoices, incoming.invoices)
      ).sort((a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime());

      const finalPurchases = (
        mode === 'replace' ? incoming.purchases : mergeById(purchases, incoming.purchases)
      ).sort((a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime());

      const finalNotifications =
        mode === 'replace'
          ? incoming.notifications
          : mergeById(
              notifications.filter((n) => !String(n.id || '').startsWith('low-stock-')),
              incoming.notifications
            );

      const finalProfile: BusinessProfile =
        mode === 'replace'
          ? incoming.businessProfile
          : {
              ...businessProfile,
              ...incoming.businessProfile,
              logo: incoming.businessProfile.logo ?? businessProfile.logo,
            };

      // 1. Apply to React state & ref immediately
      latestStateRef.current.categoriesDocs = finalCatsDocs;
      latestStateRef.current.categories = finalCategories;
      latestStateRef.current.inventory = finalInventory;
      latestStateRef.current.customers = finalCustomers;
      latestStateRef.current.suppliers = finalSuppliers;
      latestStateRef.current.invoices = finalInvoices;
      latestStateRef.current.purchases = finalPurchases;
      latestStateRef.current.notifications = finalNotifications;
      latestStateRef.current.businessProfile = finalProfile;

      setCategoriesDocs(finalCatsDocs);
      setCategories(finalCategories);
      setInventory(finalInventory);
      setCustomers(finalCustomers);
      setSuppliers(finalSuppliers);
      setInvoices(finalInvoices);
      setPurchases(finalPurchases);
      setNotifications(finalNotifications);
      setBusinessProfile(finalProfile);

      // 2. Persist immediately to localStorage (cancelling any stale debounce timers)
      saveStorageDebounced('doctor_tools_categories_docs', finalCatsDocs, 0);
      saveStorageDebounced('doctor_tools_categories', finalCategories, 0);
      saveStorageDebounced('doctor_tools_inventory', finalInventory, 0);
      saveStorageDebounced('doctor_tools_customers', finalCustomers, 0);
      saveStorageDebounced('doctor_tools_suppliers', finalSuppliers, 0);
      saveStorageDebounced('doctor_tools_invoices', finalInvoices, 0);
      saveStorageDebounced('doctor_tools_purchases', finalPurchases, 0);
      saveStorageDebounced('doctor_tools_notifications', finalNotifications, 0);
      saveStorageDebounced('doctor_tools_profile', finalProfile, 0);
      try {
        if (options?.restorePassword && backup.settings?.authPassword) {
          localStorage.setItem('autoserv_password', backup.settings.authPassword);
        }
      } catch (e) {
        console.warn('LocalStorage restore save warning:', e);
      }

      const counts: BackupSummary = {
        inventoryCount: finalInventory.length,
        categoriesCount: finalCategories.length,
        customersCount: finalCustomers.length,
        suppliersCount: finalSuppliers.length,
        invoicesCount: finalInvoices.length,
        purchasesCount: finalPurchases.length,
        notificationsCount: finalNotifications.length,
      };

      // 3. Persist to Firestore in safe chunked batches

      let cloudSynced = false;
      let cloudError: string | undefined;

      if (!canUseCloud || !uid) {
        isRestoringRef.current = false;
        setSyncStatus('synced');
        return {
          success: true,
          cloudSynced: false,
          cloudError: 'الوضع المحلي مفعل - سجل الدخول بحساب Google لتفعيل المزامنة السحابية',
          counts,
        };
      }

      try {
        const now = Date.now();

        // Business profile (cannot delete per rules; preserve existing.createdAt on update)
        const profileRef = doc(db, 'users', uid, 'profile', 'businessProfile');
        const existingProfileSnap = await getDoc(profileRef);
        const profileCreatedAt = existingProfileSnap.exists()
          ? safeTimestamp(existingProfileSnap.data().createdAt, now)
          : safeTimestamp(finalProfile.createdAt, now);
        await setDoc(profileRef, sanitizeProfilePayload(uid, finalProfile, profileCreatedAt, now));

        // Subcollections
        const subcollections: Array<{
          name: string;
          items: Array<{ id: string; data: Record<string, unknown> }>;
        }> = [
          {
            name: 'categories',
            items: finalCatsDocs
              .filter((c) => isValidFirestoreId(c.id))
              .map((c) => {
                const catCreated = safeTimestamp((c as Category & { createdAt?: number }).createdAt, now);
                return {
                  id: c.id,
                  data: {
                    ownerId: uid,
                    name: clampNonEmptyString(c.name, 100, 'أخرى'),
                    createdAt: catCreated,
                    updatedAt: safeTimestamp((c as Category & { updatedAt?: number }).updatedAt, now),
                  },
                };
              }),
          },
          {
            name: 'inventory',
            items: finalInventory
              .filter((item) => isValidFirestoreId(item.id))
              .map((item) => ({
                id: item.id,
                data: sanitizeInventoryPayload(uid, item, item.createdAt || now, item.updatedAt || now),
              })),
          },
          {
            name: 'customers',
            items: finalCustomers
              .filter((c) => isValidFirestoreId(c.id))
              .map((c) => ({
                id: c.id,
                data: sanitizeCustomerPayload(uid, c, c.serialNumber, c.createdAt || now, c.updatedAt || now),
              })),
          },
          {
            name: 'suppliers',
            items: finalSuppliers
              .filter((s) => isValidFirestoreId(s.id))
              .map((s) => ({
                id: s.id,
                data: sanitizeSupplierPayload(uid, s, s.createdAt || now, s.updatedAt || now),
              })),
          },
          {
            name: 'invoices',
            items: finalInvoices
              .filter((inv) => isValidFirestoreId(inv.id))
              .map((inv) => ({
                id: inv.id,
                data: sanitizeInvoicePayload(uid, inv, inv.invoiceNumber, inv.createdAt || now, inv.updatedAt || now),
              })),
          },
          {
            name: 'purchases',
            items: finalPurchases
              .filter((p) => isValidFirestoreId(p.id))
              .map((p) => ({
                id: p.id,
                data: sanitizePurchasePayload(uid, p, p.createdAt || now, p.updatedAt || now),
              })),
          },
          {
            name: 'notifications',
            items: finalNotifications
              .filter((n) => isValidFirestoreId(n.id))
              .map((n) => ({
                id: n.id,
                data: {
                  ownerId: uid,
                  message: clampNonEmptyString(n.message, 500, 'إشعار'),
                  date: clampNonEmptyString(n.date, 50, new Date().toISOString()),
                  read: Boolean(n.read),
                  createdAt: safeTimestamp(n.createdAt, now),
                  updatedAt: safeTimestamp(n.updatedAt, now),
                },
              })),
          },
        ];

        const deleteOps: Array<(batch: WriteBatch) => void> = [];
        const writeOps: Array<(batch: WriteBatch) => void> = [];

        for (const col of subcollections) {
          const snap = await getDocs(buildUserSubcollectionQuery(uid, col.name, isStoreAdmin));
          const existingCreatedAt = new Map<string, number>();
          snap.docs.forEach((d) => {
            const ca = d.data()?.createdAt;
            if (typeof ca === 'number') existingCreatedAt.set(d.id, ca);
            if (mode === 'replace') {
              deleteOps.push((batch) => batch.delete(d.ref));
            }
          });

          for (const item of col.items) {
            const ref = doc(db, 'users', uid, col.name, item.id);
            const preservedCreatedAt =
              mode === 'merge' && existingCreatedAt.has(item.id)
                ? existingCreatedAt.get(item.id)!
                : (item.data.createdAt as number);
            const payload = {
              ...item.data,
              createdAt: preservedCreatedAt,
            };
            writeOps.push((batch) => batch.set(ref, payload));
          }
        }

        if (deleteOps.length > 0) {
          await commitOpsInChunks(deleteOps);
        }
        if (writeOps.length > 0) {
          await commitOpsInChunks(writeOps);
        }

        clearAllSyncTrackers(uid);
        try {
          localStorage.setItem(`doctor_tools_cloud_synced_v1_${uid}`, 'true');
        } catch {}

        cloudSynced = true;
        const verifiedAt = new Date();
        setCloudStats({
          inventory: finalInventory.length,
          categories: finalCatsDocs.length,
          customers: finalCustomers.length,
          suppliers: finalSuppliers.length,
          invoices: finalInvoices.length,
          purchases: finalPurchases.length,
          notifications: finalNotifications.length,
          hasProfile: true,
          verifiedAt,
        });
        setSyncStatus('synced');
        setLastSyncError(null);
        setLastSyncTime(verifiedAt);
      } catch (err) {
        cloudError = err instanceof Error ? err.message : String(err);
        handleFirestoreError(err, OperationType.WRITE, `users/${uid}/restore`);
        setSyncStatus('error');
        setLastSyncError(cloudError);
      } finally {
        isRestoringRef.current = false;
      }

      return {
        success: true,
        cloudSynced,
        cloudError,
        counts,
      };
    },
    [businessProfile, canUseCloud, categoriesDocs, customers, inventory, invoices, isStoreAdmin, notifications, purchases, suppliers, uid]
  );

  const resetAllSystemData = useCallback(
    async (options?: { resetCategories?: boolean; resetProfile?: boolean }) => {
      const shouldResetCategories = Boolean(options?.resetCategories);
      const shouldResetProfile = Boolean(options?.resetProfile);

      isRestoringRef.current = true;
      setSyncStatus('syncing');

      const defaultProfile: BusinessProfile = {
        name: 'Doctor Tools',
        phone: '',
        address: 'القاهرة، مصر',
        description: 'نظام متكامل لإدارة قطع غيار السيارات والعدد والأدوات',
        logo: '/logo.png',
      };

      // 1. Clear React state & ref immediately
      latestStateRef.current.inventory = [];
      latestStateRef.current.customers = [];
      latestStateRef.current.suppliers = [];
      latestStateRef.current.invoices = [];
      latestStateRef.current.purchases = [];
      latestStateRef.current.notifications = [];
      if (shouldResetCategories) {
        latestStateRef.current.categoriesDocs = [];
        latestStateRef.current.categories = [];
      }
      if (shouldResetProfile) {
        latestStateRef.current.businessProfile = defaultProfile;
      }

      setInventory([]);
      setCustomers([]);
      setSuppliers([]);
      setInvoices([]);
      setPurchases([]);
      setNotifications([]);
      if (shouldResetCategories) {
        setCategoriesDocs([]);
        setCategories([]);
      }
      if (shouldResetProfile) {
        setBusinessProfile(defaultProfile);
      }

      // 2. Clear localStorage immediately so syncNow never re-uploads deleted items
      saveStorageDebounced('doctor_tools_inventory', [], 0);
      saveStorageDebounced('doctor_tools_customers', [], 0);
      saveStorageDebounced('doctor_tools_suppliers', [], 0);
      saveStorageDebounced('doctor_tools_invoices', [], 0);
      saveStorageDebounced('doctor_tools_purchases', [], 0);
      saveStorageDebounced('doctor_tools_notifications', [], 0);
      if (shouldResetCategories) {
        saveStorageDebounced('doctor_tools_categories_docs', [], 0);
        saveStorageDebounced('doctor_tools_categories', [], 0);
      }
      if (shouldResetProfile) {
        saveStorageDebounced('doctor_tools_profile', defaultProfile, 0);
      }

      // 3. Delete all documents from Firestore subcollections in chunked batches
      let cloudSynced = false;
      let deletedCloudDocs = 0;
      let cloudError: string | undefined;

      if (!canUseCloud || !uid) {
        isRestoringRef.current = false;
        setSyncStatus('synced');
        return {
          success: true,
          cloudSynced: false,
          deletedCloudDocs: 0,
          cloudError: 'الوضع المحلي مفعل - سجل الدخول بحساب Google لمسح البيانات السحابية',
        };
      }

      try {
        const subcollectionsToClear = [
          'inventory',
          'customers',
          'suppliers',
          'invoices',
          'purchases',
          'notifications',
          ...(shouldResetCategories ? ['categories'] : []),
        ];

        const deleteOps: Array<(batch: WriteBatch) => void> = [];
        for (const colName of subcollectionsToClear) {
          const snap = await getDocs(buildUserSubcollectionQuery(uid, colName, isStoreAdmin));
          snap.docs.forEach((d) => {
            deleteOps.push((batch) => batch.delete(d.ref));
          });
        }

        if (deleteOps.length > 0) {
          await commitOpsInChunks(deleteOps);
        }
        deletedCloudDocs = deleteOps.length;

        if (shouldResetProfile) {
          const now = Date.now();
          const profileRef = doc(db, 'users', uid, 'profile', 'businessProfile');
          const existingProfileSnap = await getDoc(profileRef);
          const profileCreatedAt = existingProfileSnap.exists()
            ? safeTimestamp(existingProfileSnap.data().createdAt, now)
            : now;
          await setDoc(profileRef, sanitizeProfilePayload(uid, defaultProfile, profileCreatedAt, now));
        }

        clearAllSyncTrackers(uid);
        try {
          localStorage.setItem(`doctor_tools_cloud_synced_v1_${uid}`, 'true');
        } catch {}

        cloudSynced = true;
        const verifiedAt = new Date();
        setCloudStats((prev) => ({
          inventory: 0,
          categories: shouldResetCategories ? 0 : (prev?.categories ?? latestStateRef.current.categoriesDocs.length),
          customers: 0,
          suppliers: 0,
          invoices: 0,
          purchases: 0,
          notifications: 0,
          hasProfile: true,
          verifiedAt,
        }));
        setSyncStatus('synced');
        setLastSyncError(null);
        setLastSyncTime(verifiedAt);
      } catch (err) {
        cloudError = err instanceof Error ? err.message : String(err);
        handleFirestoreError(err, OperationType.DELETE, `users/${uid}/*`);
        setSyncStatus('error');
        setLastSyncError(cloudError);
      } finally {
        isRestoringRef.current = false;
      }

      return {
        success: true,
        cloudSynced,
        deletedCloudDocs,
        cloudError,
      };
    },
    [canUseCloud, isStoreAdmin, uid]
  );

  // Admin-only listeners for Store Access Code & Authorized Members list
  useEffect(() => {
    if (!canUseCloud || !isStoreAdmin) {
      setStoreMembers([]);
      return;
    }

    let active = true;
    const accessConfigRef = doc(db, 'users', SHARED_STORE_ID, 'config', 'access');

    getDoc(accessConfigRef)
      .then((snap) => {
        if (!active) return;
        const existingCode = snap.exists() && typeof snap.data()?.accessCode === 'string' ? snap.data().accessCode : null;
        if (existingCode && existingCode !== '2026') {
          setStoreAccessCode(existingCode);
        } else {
          const now = Date.now();
          const createdAt = snap.exists() ? safeTimestamp(snap.data()?.createdAt, now) : now;
          setDoc(accessConfigRef, {
            ownerId: SHARED_STORE_ID,
            accessCode: DEFAULT_STORE_ACCESS_CODE,
            updatedBy: (firebaseUser?.email || 'admin').slice(0, 200),
            createdAt,
            updatedAt: now,
          }).catch(() => {});
          setStoreAccessCode(DEFAULT_STORE_ACCESS_CODE);
        }
      })
      .catch(() => {});

    const unsubMembers = onSnapshot(
      query(collection(db, 'users', SHARED_STORE_ID, 'members'), where('ownerId', '==', SHARED_STORE_ID)),
      (snap) => {
        if (!active) return;
        const list = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              uid: d.id,
              email: typeof data.email === 'string' ? data.email : '',
              displayName: typeof data.displayName === 'string' ? data.displayName : 'مستخدم',
              role: data.role === 'admin' ? 'admin' : 'member',
              createdAt: typeof data.createdAt === 'number' ? data.createdAt : undefined,
              updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : undefined,
            } as StoreMemberRecord;
          })
          .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        setStoreMembers(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, `users/${SHARED_STORE_ID}/members`);
      }
    );

    return () => {
      active = false;
      try { unsubMembers(); } catch {}
    };
  }, [canUseCloud, firebaseUser?.email, isStoreAdmin]);

  const updateStoreAccessCode = useCallback(
    async (rawCode: string): Promise<{ success: boolean; error?: string }> => {
      if (!canUseCloud || !isStoreAdmin) {
        return { success: false, error: 'هذه الصلاحية متاحة لمدير النظام فقط.' };
      }
      const trimmed = rawCode.trim();
      if (trimmed.length < 4 || trimmed.length > 32) {
        return { success: false, error: 'كود السيستم يجب أن يتكون من 4 إلى 32 حرفاً أو رقماً.' };
      }
      try {
        const now = Date.now();
        const accessConfigRef = doc(db, 'users', SHARED_STORE_ID, 'config', 'access');
        const snap = await getDoc(accessConfigRef);
        const createdAt = snap.exists() ? safeTimestamp(snap.data()?.createdAt, now) : now;
        await setDoc(accessConfigRef, {
          ownerId: SHARED_STORE_ID,
          accessCode: trimmed,
          updatedBy: (firebaseUser?.email || 'admin').slice(0, 200),
          createdAt,
          updatedAt: now,
        });
        setStoreAccessCode(trimmed);
        return { success: true };
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `users/${SHARED_STORE_ID}/config/access`);
        return { success: false, error: 'تعذر تحديث كود السيستم حالياً.' };
      }
    },
    [canUseCloud, firebaseUser?.email, isStoreAdmin]
  );

  const removeStoreMember = useCallback(
    async (memberUid: string): Promise<{ success: boolean; error?: string }> => {
      if (!canUseCloud || !isStoreAdmin || !isValidFirestoreId(memberUid)) {
        return { success: false, error: 'تعذر إزالة هذا الحساب.' };
      }
      try {
        await deleteDoc(doc(db, 'users', SHARED_STORE_ID, 'members', memberUid));
        return { success: true };
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `users/${SHARED_STORE_ID}/members/${memberUid}`);
        return { success: false, error: 'تعذر إلغاء صلاحية الحساب حالياً.' };
      }
    },
    [canUseCloud, isStoreAdmin]
  );

  const contextValue = useMemo(() => ({
    inventory,
    categories,
    customers,
    suppliers,
    invoices,
    purchases,
    notifications: currentNotifications,
    businessProfile,
    syncStatus,
    isLiveSyncActive: canUseCloud,
    lastSyncTime,
    lastSyncError,
    cloudStats,
    syncNow,
    storeAccessCode,
    storeMembers,
    updateStoreAccessCode,
    removeStoreMember,
    addInventoryItem,
    updateInventoryItem,
    deleteInventoryItem,
    addCategory,
    removeCategory,
    addCustomer,
    updateCustomer,
    reconcileCustomerBalance,
    deleteCustomer,
    addSupplier,
    updateSupplier,
    deleteSupplier,
    createInvoice,
    updateInvoice,
    deleteInvoice,
    createPurchase,
    recordCustomerPayment,
    recordSupplierPayment,
    markAllNotificationsRead,
    updateBusinessProfile,
    autoBackupEnabled,
    setAutoBackupEnabled,
    lastAutoBackupAt,
    triggerAutoBackupDownload,
    exportFullBackup,
    restoreFullBackup,
    resetAllSystemData
  }), [
    inventory,
    categories,
    customers,
    suppliers,
    invoices,
    purchases,
    currentNotifications,
    businessProfile,
    syncStatus,
    canUseCloud,
    lastSyncTime,
    lastSyncError,
    cloudStats,
    syncNow,
    storeAccessCode,
    storeMembers,
    updateStoreAccessCode,
    removeStoreMember,
    addInventoryItem,
    updateInventoryItem,
    deleteInventoryItem,
    addCategory,
    removeCategory,
    addCustomer,
    updateCustomer,
    reconcileCustomerBalance,
    deleteCustomer,
    addSupplier,
    updateSupplier,
    deleteSupplier,
    createInvoice,
    updateInvoice,
    deleteInvoice,
    createPurchase,
    recordCustomerPayment,
    recordSupplierPayment,
    markAllNotificationsRead,
    updateBusinessProfile,
    autoBackupEnabled,
    setAutoBackupEnabled,
    lastAutoBackupAt,
    triggerAutoBackupDownload,
    exportFullBackup,
    restoreFullBackup,
    resetAllSystemData
  ]);

  return (
    <AppDataContext.Provider value={contextValue}>
      {children}
    </AppDataContext.Provider>
  );
}

export function useAppData() {
  const context = useContext(AppDataContext);
  if (!context) {
    throw new Error('useAppData must be used within AppDataProvider');
  }
  return context;
}
