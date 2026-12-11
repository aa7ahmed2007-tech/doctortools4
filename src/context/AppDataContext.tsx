import React, { createContext, useContext, useState, ReactNode, useMemo, useEffect, useCallback, useRef } from 'react';
import { db, auth } from '../lib/firebase';
import { collection, doc, onSnapshot, setDoc, deleteDoc, writeBatch, getDocs, getDoc, query, where, type WriteBatch } from 'firebase/firestore';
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

const commitOpsInChunks = async (ops: Array<(batch: WriteBatch) => void>) => {
  const CHUNK_SIZE = 400;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    const slice = ops.slice(i, i + CHUNK_SIZE);
    slice.forEach((fn) => fn(batch));
    await batch.commit();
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
    if (timers[key]) clearTimeout(timers[key]);
    timers[key] = setTimeout(() => {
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
  if (typeof invoice.customCustomerName === 'string' && invoice.customCustomerName.length > 0) {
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

      // Auto-migrate any data previously saved under this user's personal UID into the unified shared main_store workspace
      if (hasStoreAccess && personalUid && personalUid !== SHARED_STORE_ID) {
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
          // Non-fatal: continue reconciling against main_store even if personal workspace is empty
        }
      }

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

      // Normalize any legacy invalid Firestore IDs so zero local records are skipped
      const invIdMap = new Map<string, string>();
      const localInv = localInvRaw.map((item) => {
        if (isValidFirestoreId(item.id)) return item;
        const nextId = makeLocalDocId('inv');
        invIdMap.set(item.id, nextId);
        return { ...item, id: nextId };
      });

      const custIdMap = new Map<string, string>();
      const localCust = localCustRaw.map((c) => {
        if (isValidFirestoreId(c.id)) return c;
        const nextId = makeLocalDocId('cust');
        custIdMap.set(c.id, nextId);
        return { ...c, id: nextId };
      });

      const supIdMap = new Map<string, string>();
      const localSup = localSupRaw.map((s) => {
        if (isValidFirestoreId(s.id)) return s;
        const nextId = makeLocalDocId('sup');
        supIdMap.set(s.id, nextId);
        return { ...s, id: nextId };
      });

      const localInvs = localInvsRaw.map((inv) => {
        const nextId = isValidFirestoreId(inv.id) ? inv.id : makeLocalDocId('invdoc');
        const mappedCustomerId = custIdMap.get(inv.customerId) || inv.customerId;
        const mappedItems = Array.isArray(inv.items)
          ? inv.items.map((it) => ({ ...it, itemId: invIdMap.get(it.itemId) || it.itemId }))
          : [];
        return { ...inv, id: nextId, customerId: mappedCustomerId, items: mappedItems };
      });

      const localPur = localPurRaw.map((p) => {
        const nextId = isValidFirestoreId(p.id) ? p.id : makeLocalDocId('pur');
        const mappedSupplierId = supIdMap.get(p.supplierId) || p.supplierId;
        const mappedItems = Array.isArray(p.items)
          ? p.items.map((it) => ({ ...it, itemId: invIdMap.get(it.itemId) || it.itemId }))
          : [];
        return { ...p, id: nextId, supplierId: mappedSupplierId, items: mappedItems };
      });

      const localNotifs = localNotifsRaw.map((n) =>
        isValidFirestoreId(n.id) ? n : { ...n, id: makeLocalDocId('notif') }
      );

      // Fetch ALL remote collections + business profile in parallel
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

      // 2. Categories reconciliation (upload any local categories missing in Firestore & backfill legacy docs)
      const remoteCatsByName = new Map<string, Category>();
      catSnap.docs.forEach((d) => {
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
        if (c.name && c.name.trim()) {
          localCatDocByName.set(c.name.trim(), c);
        }
      });

      for (const name of localCatNames) {
        if (!remoteCatsByName.has(name)) {
          const existingLocalDoc = localCatDocByName.get(name);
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
      const mergedCatDocs = Array.from(remoteCatsByName.values());
      const mergedCatNames = mergedCatDocs.map((c) => c.name);

      // 3. Inventory reconciliation
      const remoteInvMap = new Map<string, InventoryItem>();
      invSnap.docs.forEach((d) => {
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
        if (!remote) {
          const payload = sanitizeInventoryPayload(uid, item, item.createdAt || now, item.updatedAt || now);
          writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'inventory', item.id), payload));
          remoteInvMap.set(item.id, { ...item, createdAt: payload.createdAt, updatedAt: payload.updatedAt });
        } else if (safeTimestamp(item.updatedAt, 0) > safeTimestamp(remote.updatedAt, 0)) {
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
        const data = d.data();
        const cust = { ...data, id: d.id } as Customer;
        remoteCustMap.set(d.id, cust);
        if ((!data.ownerId || !data.createdAt) && (!data.ownerId || data.ownerId === uid) && isValidFirestoreId(d.id)) {
          const payload = sanitizeCustomerPayload(uid, cust, cust.serialNumber, cust.createdAt || now, cust.updatedAt || now);
          writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'customers', d.id), payload));
        }
      });
      for (const c of localCust) {
        const remote = remoteCustMap.get(c.id);
        if (!remote) {
          const payload = sanitizeCustomerPayload(uid, c, c.serialNumber, c.createdAt || now, c.updatedAt || now);
          writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'customers', c.id), payload));
          remoteCustMap.set(c.id, { ...c, createdAt: payload.createdAt, updatedAt: payload.updatedAt });
        } else if (safeTimestamp(c.updatedAt, 0) > safeTimestamp(remote.updatedAt, 0)) {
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
        const data = d.data();
        const sup = { ...data, id: d.id } as Supplier;
        remoteSupMap.set(d.id, sup);
        if ((!data.ownerId || !data.createdAt) && (!data.ownerId || data.ownerId === uid) && isValidFirestoreId(d.id)) {
          const payload = sanitizeSupplierPayload(uid, sup, sup.createdAt || now, sup.updatedAt || now);
          writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'suppliers', d.id), payload));
        }
      });
      for (const s of localSup) {
        const remote = remoteSupMap.get(s.id);
        if (!remote) {
          const payload = sanitizeSupplierPayload(uid, s, s.createdAt || now, s.updatedAt || now);
          writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'suppliers', s.id), payload));
          remoteSupMap.set(s.id, { ...s, createdAt: payload.createdAt, updatedAt: payload.updatedAt });
        } else if (safeTimestamp(s.updatedAt, 0) > safeTimestamp(remote.updatedAt, 0)) {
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
        if (!remote) {
          const payload = sanitizeInvoicePayload(uid, inv, inv.invoiceNumber, inv.createdAt || now, inv.updatedAt || now);
          writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'invoices', inv.id), payload));
          remoteInvsMap.set(inv.id, { ...inv, createdAt: payload.createdAt as number, updatedAt: payload.updatedAt as number });
        } else if (safeTimestamp(inv.updatedAt, 0) > safeTimestamp(remote.updatedAt, 0)) {
          const preservedCreated = safeTimestamp(remote.createdAt, inv.createdAt || now);
          const payload = sanitizeInvoicePayload(uid, inv, inv.invoiceNumber || remote.invoiceNumber, preservedCreated, safeTimestamp(inv.updatedAt, now));
          writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'invoices', inv.id), payload));
          remoteInvsMap.set(inv.id, { ...inv, createdAt: payload.createdAt as number, updatedAt: payload.updatedAt as number });
        }
      }
      const mergedInvs = Array.from(remoteInvsMap.values()).sort(
        (a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime()
      );

      // 7. Purchases reconciliation
      const remotePurMap = new Map<string, PurchaseOrder>();
      purSnap.docs.forEach((d) => {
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
        if (!remote) {
          const payload = sanitizePurchasePayload(uid, p, p.createdAt || now, p.updatedAt || now);
          writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'purchases', p.id), payload));
          remotePurMap.set(p.id, { ...p, createdAt: payload.createdAt, updatedAt: payload.updatedAt });
        } else if (safeTimestamp(p.updatedAt, 0) > safeTimestamp(remote.updatedAt, 0)) {
          const preservedCreated = safeTimestamp(remote.createdAt, p.createdAt || now);
          const payload = sanitizePurchasePayload(uid, p, preservedCreated, safeTimestamp(p.updatedAt, now));
          writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'purchases', p.id), payload));
          remotePurMap.set(p.id, { ...p, createdAt: payload.createdAt, updatedAt: payload.updatedAt });
        }
      }
      const mergedPur = Array.from(remotePurMap.values()).sort(
        (a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime()
      );

      // 8. Notifications reconciliation
      const remoteNotifMap = new Map<string, AppNotification>();
      notifSnap.docs.forEach((d) => {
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
        if (!remote) {
          const payload = sanitizeNotificationPayload(uid, n, n.createdAt || now, n.updatedAt || now);
          writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'notifications', n.id), payload));
          remoteNotifMap.set(n.id, { ...n, createdAt: payload.createdAt, updatedAt: payload.updatedAt });
        } else if (safeTimestamp(n.updatedAt, 0) > safeTimestamp(remote.updatedAt, 0)) {
          const preservedCreated = safeTimestamp(remote.createdAt, n.createdAt || now);
          const payload = sanitizeNotificationPayload(uid, n, preservedCreated, safeTimestamp(n.updatedAt, now));
          writeOps.push((batch) => batch.set(doc(db, 'users', uid, 'notifications', n.id), payload));
          remoteNotifMap.set(n.id, { ...n, createdAt: payload.createdAt, updatedAt: payload.updatedAt });
        }
      }
      const mergedNotifs = Array.from(remoteNotifMap.values());

      // Commit all pending uploads in safe chunked batches (max 400 writes per batch)
      if (writeOps.length > 0) {
        await commitOpsInChunks(writeOps);
      }

      // Apply merged data to state and localStorage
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
      syncNow();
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
        updateStat({ categories: snap.size });
        if (!snap.empty) {
          const cats = snap.docs.map(t => ({
            id: t.id,
            name: t.data().name,
            createdAt: t.data().createdAt,
            updatedAt: t.data().updatedAt,
          }));
          setCategoriesDocs(cats);
          if (cats.length > 0) {
            const catNames = cats.map(c => c.name);
            setCategories(catNames);
            saveStorageDebounced('doctor_tools_categories', catNames, 0);
            saveStorageDebounced('doctor_tools_categories_docs', cats, 0);
          }
        }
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
        updateStat({ inventory: snap.size });
        const list = snap.docs
          .map(d => ({ ...d.data(), id: d.id } as InventoryItem))
          .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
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
        updateStat({ customers: snap.size });
        const list = snap.docs
          .map(d => ({ ...d.data(), id: d.id } as Customer))
          .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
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
        updateStat({ suppliers: snap.size });
        const list = snap.docs
          .map(d => ({ ...d.data(), id: d.id } as Supplier))
          .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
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
        updateStat({ invoices: snap.size });
        const list = snap.docs
          .map(d => ({ ...d.data(), id: d.id } as Invoice))
          .sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));
        setInvoices(list);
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
        updateStat({ purchases: snap.size });
        const list = snap.docs
          .map(d => ({ ...d.data(), id: d.id } as PurchaseOrder))
          .sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));
        setPurchases(list);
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
        updateStat({ notifications: snap.size });
        const list = snap.docs.map(d => ({ ...d.data(), id: d.id } as AppNotification));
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
    try {
      localStorage.setItem('doctor_tools_inventory', JSON.stringify(nextInv));
    } catch {}

    if (canUseCloud && uid && newRef) {
      const writePromise = safeFirestoreOperation(async () => {
        await setDoc(newRef, sanitizeInventoryPayload(uid, { ...cleanedItem, date: effectiveDate }, effectiveCreatedAt, now));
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
    try {
      localStorage.setItem('doctor_tools_inventory', JSON.stringify(nextInv));
    } catch {}

    if (canUseCloud && uid && isValidFirestoreId(id)) {
      safeFirestoreOperation(async () => {
        await setDoc(doc(db, 'users', uid, 'inventory', id), sanitizeInventoryPayload(uid, finalPayload, createdAt, now), { merge: true });
      }, `users/${uid}/inventory/${id}`, OperationType.UPDATE);
    }
  }, [canUseCloud, safeFirestoreOperation, uid]);
  
  const deleteInventoryItem = useCallback(async (id: string) => {
    setInventory(prev => {
      const updated = prev.filter(inv => inv.id !== id);
      try {
        localStorage.setItem('doctor_tools_inventory', JSON.stringify(updated));
      } catch {}
      return updated;
    });

    if (canUseCloud && uid && isValidFirestoreId(id)) {
      safeFirestoreOperation(async () => {
        await deleteDoc(doc(db, 'users', uid, 'inventory', id));
      }, `users/${uid}/inventory/${id}`, OperationType.DELETE);
    }
  }, [canUseCloud, uid]);

  const addCategory = useCallback(async (category: string) => {
    const catName = clampString(category.trim(), 100);
    if (!catName) return;

    const now = Date.now();
    const newRef = canUseCloud && uid ? doc(collection(db, 'users', uid, 'categories')) : null;
    const newCatId = newRef ? newRef.id : makeLocalDocId('cat');

    setCategories(prev => {
      const updated = prev.includes(catName) ? prev : [...prev, catName];
      try { localStorage.setItem('doctor_tools_categories', JSON.stringify(updated)); } catch {}
      return updated;
    });
    setCategoriesDocs(prev => {
      const updated = prev.some(c => c.name === catName) ? prev : [...prev, { id: newCatId, name: catName }];
      try { localStorage.setItem('doctor_tools_categories_docs', JSON.stringify(updated)); } catch {}
      return updated;
    });

    if (canUseCloud && uid && newRef) {
      safeFirestoreOperation(async () => {
        await setDoc(newRef, { ownerId: uid, name: catName, createdAt: now, updatedAt: now });
      }, `users/${uid}/categories/${newCatId}`, OperationType.CREATE);
    }
  }, [canUseCloud, uid]);
  
  const removeCategory = useCallback(async (categoryName: string) => {
    const cat = categoriesDocs.find(c => c.name === categoryName);
    setCategories(prev => {
      const updated = prev.filter(c => c !== categoryName);
      try { localStorage.setItem('doctor_tools_categories', JSON.stringify(updated)); } catch {}
      return updated;
    });
    setCategoriesDocs(prev => {
      const updated = prev.filter(c => c.name !== categoryName);
      try { localStorage.setItem('doctor_tools_categories_docs', JSON.stringify(updated)); } catch {}
      return updated;
    });

    if (canUseCloud && uid && cat && isValidFirestoreId(cat.id)) {
      safeFirestoreOperation(async () => {
        await deleteDoc(doc(db, 'users', uid, 'categories', cat.id));
      }, `users/${uid}/categories/${cat.id}`, OperationType.DELETE);
    }
  }, [canUseCloud, categoriesDocs, uid]);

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
    try { localStorage.setItem('doctor_tools_customers', JSON.stringify(nextCusts)); } catch {}

    if (canUseCloud && uid && newRef) {
      const writePromise = safeFirestoreOperation(async () => {
        await setDoc(newRef, sanitizeCustomerPayload(uid, newCust, serialNumber, effectiveCreatedAt, now));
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
    try { localStorage.setItem('doctor_tools_customers', JSON.stringify(nextCusts)); } catch {}

    if (canUseCloud && uid && isValidFirestoreId(id)) {
      safeFirestoreOperation(async () => {
        await setDoc(doc(db, 'users', uid, 'customers', id), sanitizeCustomerPayload(uid, finalPayload, serialNumber, createdAt, now), { merge: true });
      }, `users/${uid}/customers/${id}`, OperationType.UPDATE);
    }
  }, [canUseCloud, safeFirestoreOperation, uid]);

  const deleteCustomer = useCallback(async (id: string) => {
    const nextCusts = latestStateRef.current.customers.filter(c => c.id !== id);
    latestStateRef.current.customers = nextCusts;
    setCustomers(nextCusts);
    try { localStorage.setItem('doctor_tools_customers', JSON.stringify(nextCusts)); } catch {}

    if (canUseCloud && uid && isValidFirestoreId(id)) {
      safeFirestoreOperation(async () => {
        await deleteDoc(doc(db, 'users', uid, 'customers', id));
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
    try { localStorage.setItem('doctor_tools_suppliers', JSON.stringify(nextSups)); } catch {}

    if (canUseCloud && uid && newRef) {
      const writePromise = safeFirestoreOperation(async () => {
        await setDoc(newRef, sanitizeSupplierPayload(uid, newSup, effectiveCreatedAt, now));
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
    try { localStorage.setItem('doctor_tools_suppliers', JSON.stringify(nextSups)); } catch {}

    if (canUseCloud && uid && isValidFirestoreId(id)) {
      safeFirestoreOperation(async () => {
        await setDoc(doc(db, 'users', uid, 'suppliers', id), sanitizeSupplierPayload(uid, finalPayload, createdAt, now), { merge: true });
      }, `users/${uid}/suppliers/${id}`, OperationType.UPDATE);
    }
  }, [canUseCloud, safeFirestoreOperation, uid]);

  const deleteSupplier = useCallback(async (id: string) => {
    const nextSups = latestStateRef.current.suppliers.filter(s => s.id !== id);
    latestStateRef.current.suppliers = nextSups;
    setSuppliers(nextSups);
    try { localStorage.setItem('doctor_tools_suppliers', JSON.stringify(nextSups)); } catch {}

    if (canUseCloud && uid && isValidFirestoreId(id)) {
      safeFirestoreOperation(async () => {
        await deleteDoc(doc(db, 'users', uid, 'suppliers', id));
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
    try { localStorage.setItem('doctor_tools_invoices', JSON.stringify(nextInvoices)); } catch {}

    const qtyUpdates = new Map<string, number>();
    let targetCustomerUpdate: { id: string; balance: number } | null = null;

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
        try { localStorage.setItem('doctor_tools_inventory', JSON.stringify(nextInv)); } catch {}
      }

      const remaining = roundMoney(normalizedTotal - normalizedPaid);
      if (remaining !== 0 && invoice.customerId) {
        const nextCusts = latestStateRef.current.customers.map(c => {
          if (c.id === invoice.customerId) {
            const nextBal = roundMoney(c.balance + remaining);
            targetCustomerUpdate = { id: c.id, balance: nextBal };
            return { ...c, balance: nextBal, updatedAt: now };
          }
          return c;
        });
        latestStateRef.current.customers = nextCusts;
        setCustomers(nextCusts);
        try { localStorage.setItem('doctor_tools_customers', JSON.stringify(nextCusts)); } catch {}
      }
    }

    if (canUseCloud && uid && newRef) {
      const pendingDeps: Promise<void>[] = [];
      if (targetCustomerUpdate && pendingDocWritesRef.current.has(targetCustomerUpdate.id)) {
        pendingDeps.push(pendingDocWritesRef.current.get(targetCustomerUpdate.id)!);
      }
      for (const itemId of qtyUpdates.keys()) {
        if (pendingDocWritesRef.current.has(itemId)) {
          pendingDeps.push(pendingDocWritesRef.current.get(itemId)!);
        }
      }

      safeFirestoreOperation(async () => {
        if (pendingDeps.length > 0) {
          await Promise.all(pendingDeps);
        }
        const batch = writeBatch(db);
        batch.set(newRef, sanitizeInvoicePayload(uid, newInv, invoiceNumber, now, now));
        
        if (!isQuote) {
          qtyUpdates.forEach((newQty, itemId) => {
            if (isValidFirestoreId(itemId)) {
              batch.update(doc(db, 'users', uid, 'inventory', itemId), { quantity: newQty, updatedAt: now });
            }
          });

          if (targetCustomerUpdate && isValidFirestoreId(targetCustomerUpdate.id)) {
            batch.update(doc(db, 'users', uid, 'customers', targetCustomerUpdate.id), {
              balance: targetCustomerUpdate.balance,
              updatedAt: now
            });
          }
        }
        
        await batch.commit();
      }, `users/${uid}/invoices/${newId}`, OperationType.CREATE);
    }
  }, [canUseCloud, safeFirestoreOperation, uid]);

  const updateInvoice = useCallback(async (id: string, invoice: Omit<Invoice, 'id' | 'invoiceNumber'>) => {
    const existingInvoice = latestStateRef.current.invoices.find(inv => inv.id === id);
    if (!existingInvoice) return;

    const now = Date.now();
    const wasQuote = existingInvoice.isQuote || false;
    const isQuote = invoice.isQuote || false;
    const normalizedTotal = roundMoney(safeNum(invoice.total, 0));
    const normalizedPaid = isQuote ? 0 : roundMoney(safeNum(invoice.paid, 0));

    const updatedInvPayload = {
      ...invoice,
      total: normalizedTotal,
      paid: normalizedPaid,
    };

    const nextInvoices = latestStateRef.current.invoices
      .map(inv => inv.id === id ? { ...inv, ...updatedInvPayload, updatedAt: now } : inv)
      .sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));
    latestStateRef.current.invoices = nextInvoices;
    setInvoices(nextInvoices);
    try { localStorage.setItem('doctor_tools_invoices', JSON.stringify(nextInvoices)); } catch {}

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
        try { localStorage.setItem('doctor_tools_inventory', JSON.stringify(nextInv)); } catch {}
      }
    }

    // Aggregate customer balance deltas across quote <-> invoice transitions and customer changes
    const oldRemaining = wasQuote ? 0 : roundMoney(safeNum(existingInvoice.total, 0) - safeNum(existingInvoice.paid, 0));
    const newRemaining = isQuote ? 0 : roundMoney(normalizedTotal - normalizedPaid);
    const custDeltaById = new Map<string, number>();
    if (existingInvoice.customerId && oldRemaining !== 0) {
      custDeltaById.set(existingInvoice.customerId, roundMoney((custDeltaById.get(existingInvoice.customerId) || 0) - oldRemaining));
    }
    if (invoice.customerId && newRemaining !== 0) {
      custDeltaById.set(invoice.customerId, roundMoney((custDeltaById.get(invoice.customerId) || 0) + newRemaining));
    }

    const custBalanceUpdates = new Map<string, number>();
    if (custDeltaById.size > 0) {
      const nextCusts = latestStateRef.current.customers.map(c => {
        const delta = custDeltaById.get(c.id);
        if (delta && delta !== 0) {
          const nextBal = roundMoney(c.balance + delta);
          custBalanceUpdates.set(c.id, nextBal);
          return { ...c, balance: nextBal, updatedAt: now };
        }
        return c;
      });
      if (custBalanceUpdates.size > 0) {
        latestStateRef.current.customers = nextCusts;
        setCustomers(nextCusts);
        try { localStorage.setItem('doctor_tools_customers', JSON.stringify(nextCusts)); } catch {}
      }
    }

    if (canUseCloud && uid && isValidFirestoreId(id)) {
      const pendingDeps: Promise<void>[] = [];
      for (const custId of custBalanceUpdates.keys()) {
        if (pendingDocWritesRef.current.has(custId)) {
          pendingDeps.push(pendingDocWritesRef.current.get(custId)!);
        }
      }

      safeFirestoreOperation(async () => {
        if (pendingDeps.length > 0) {
          await Promise.all(pendingDeps);
        }
        const batch = writeBatch(db);
        const createdAt = existingInvoice.createdAt || now;
        batch.set(
          doc(db, 'users', uid, 'invoices', id),
          sanitizeInvoicePayload(uid, updatedInvPayload, existingInvoice.invoiceNumber, createdAt, now),
          { merge: true }
        );

        qtyUpdates.forEach((newQty, itemId) => {
          if (isValidFirestoreId(itemId)) {
            batch.update(doc(db, 'users', uid, 'inventory', itemId), { quantity: newQty, updatedAt: now });
          }
        });

        custBalanceUpdates.forEach((nextBal, custId) => {
          if (isValidFirestoreId(custId)) {
            batch.update(doc(db, 'users', uid, 'customers', custId), { balance: nextBal, updatedAt: now });
          }
        });

        await batch.commit();
      }, `users/${uid}/invoices/${id}`, OperationType.UPDATE);
    }
  }, [canUseCloud, safeFirestoreOperation, uid]);

  const deleteInvoice = useCallback(async (id: string) => {
    const invToDelete = latestStateRef.current.invoices.find(inv => inv.id === id);
    if (!invToDelete) return;

    const now = Date.now();
    const nextInvoices = latestStateRef.current.invoices.filter(inv => inv.id !== id);
    latestStateRef.current.invoices = nextInvoices;
    setInvoices(nextInvoices);
    try { localStorage.setItem('doctor_tools_invoices', JSON.stringify(nextInvoices)); } catch {}

    const qtyUpdates = new Map<string, number>();
    let targetCustomerUpdate: { id: string; balance: number } | null = null;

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
        try { localStorage.setItem('doctor_tools_inventory', JSON.stringify(nextInv)); } catch {}
      }

      const remaining = roundMoney(safeNum(invToDelete.total, 0) - safeNum(invToDelete.paid, 0));
      if (remaining !== 0 && invToDelete.customerId) {
        const nextCusts = latestStateRef.current.customers.map(c => {
          if (c.id === invToDelete.customerId) {
            const nextBal = roundMoney(c.balance - remaining);
            targetCustomerUpdate = { id: c.id, balance: nextBal };
            return { ...c, balance: nextBal, updatedAt: now };
          }
          return c;
        });
        latestStateRef.current.customers = nextCusts;
        setCustomers(nextCusts);
        try { localStorage.setItem('doctor_tools_customers', JSON.stringify(nextCusts)); } catch {}
      }
    }

    if (canUseCloud && uid && isValidFirestoreId(id)) {
      safeFirestoreOperation(async () => {
        const batch = writeBatch(db);
        batch.delete(doc(db, 'users', uid, 'invoices', id));

        if (!invToDelete.isQuote) {
          qtyUpdates.forEach((newQty, itemId) => {
            if (isValidFirestoreId(itemId)) {
              batch.update(doc(db, 'users', uid, 'inventory', itemId), { quantity: newQty, updatedAt: now });
            }
          });

          if (targetCustomerUpdate && isValidFirestoreId(targetCustomerUpdate.id)) {
            batch.update(doc(db, 'users', uid, 'customers', targetCustomerUpdate.id), {
              balance: targetCustomerUpdate.balance,
              updatedAt: now
            });
          }
        }

        await batch.commit();
      }, `users/${uid}/invoices/${id}`, OperationType.DELETE);
    }
  }, [canUseCloud, safeFirestoreOperation, uid]);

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
    try { localStorage.setItem('doctor_tools_purchases', JSON.stringify(nextPurchases)); } catch {}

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
      try { localStorage.setItem('doctor_tools_inventory', JSON.stringify(nextInv)); } catch {}
    }

    const remaining = roundMoney(normalizedTotal - normalizedPaid);
    let targetSupplierUpdate: { id: string; balance: number } | null = null;
    if (remaining !== 0 && purchase.supplierId) {
      const nextSups = latestStateRef.current.suppliers.map(s => {
        if (s.id === purchase.supplierId) {
          const nextBal = roundMoney(s.balance + remaining);
          targetSupplierUpdate = { id: s.id, balance: nextBal };
          return { ...s, balance: nextBal, updatedAt: now };
        }
        return s;
      });
      latestStateRef.current.suppliers = nextSups;
      setSuppliers(nextSups);
      try { localStorage.setItem('doctor_tools_suppliers', JSON.stringify(nextSups)); } catch {}
    }

    if (canUseCloud && uid && newRef) {
      const pendingDeps: Promise<void>[] = [];
      for (const itemId of invUpdates.keys()) {
        if (pendingDocWritesRef.current.has(itemId)) {
          pendingDeps.push(pendingDocWritesRef.current.get(itemId)!);
        }
      }
      if (targetSupplierUpdate && pendingDocWritesRef.current.has(targetSupplierUpdate.id)) {
        pendingDeps.push(pendingDocWritesRef.current.get(targetSupplierUpdate.id)!);
      }

      safeFirestoreOperation(async () => {
        if (pendingDeps.length > 0) {
          await Promise.all(pendingDeps);
        }
        const batch = writeBatch(db);
        batch.set(newRef, sanitizePurchasePayload(uid, newPur, now, now));
        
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
            balance: targetSupplierUpdate.balance,
            updatedAt: now
          });
        }
        
        await batch.commit();
      }, `users/${uid}/purchases/${newId}`, OperationType.CREATE);
    }
  }, [canUseCloud, safeFirestoreOperation, uid]);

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
    try { localStorage.setItem('doctor_tools_invoices', JSON.stringify(nextInvoices)); } catch {}

    let targetCustomerUpdate: { id: string; balance: number } | null = null;
    const nextCusts = latestStateRef.current.customers.map(c => {
      if (c.id === customerId) {
        const nextBal = roundMoney(c.balance - cleanAmount);
        targetCustomerUpdate = { id: c.id, balance: nextBal };
        return { ...c, balance: nextBal, updatedAt: now };
      }
      return c;
    });
    latestStateRef.current.customers = nextCusts;
    setCustomers(nextCusts);
    try { localStorage.setItem('doctor_tools_customers', JSON.stringify(nextCusts)); } catch {}

    if (canUseCloud && uid && newRef) {
      const pendingDep = pendingDocWritesRef.current.get(customerId);
      safeFirestoreOperation(async () => {
        if (pendingDep) {
          await pendingDep;
        }
        const batch = writeBatch(db);
        batch.set(newRef, sanitizeInvoicePayload(uid, newPayInv, invoiceNumber, now, now));

        if (targetCustomerUpdate && isValidFirestoreId(targetCustomerUpdate.id)) {
          batch.update(doc(db, 'users', uid, 'customers', targetCustomerUpdate.id), {
            balance: targetCustomerUpdate.balance,
            updatedAt: now
          });
        }

        await batch.commit();
      }, `users/${uid}/invoices/${newId}`, OperationType.CREATE);
    }

    return newId;
  }, [canUseCloud, safeFirestoreOperation, uid]);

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
    try { localStorage.setItem('doctor_tools_purchases', JSON.stringify(nextPurchases)); } catch {}

    let targetSupplierUpdate: { id: string; balance: number } | null = null;
    const nextSups = latestStateRef.current.suppliers.map(s => {
      if (s.id === supplierId) {
        const nextBal = roundMoney(s.balance - cleanAmount);
        targetSupplierUpdate = { id: s.id, balance: nextBal };
        return { ...s, balance: nextBal, updatedAt: now };
      }
      return s;
    });
    latestStateRef.current.suppliers = nextSups;
    setSuppliers(nextSups);
    try { localStorage.setItem('doctor_tools_suppliers', JSON.stringify(nextSups)); } catch {}

    if (canUseCloud && uid && newRef) {
      const pendingDep = pendingDocWritesRef.current.get(supplierId);
      safeFirestoreOperation(async () => {
        if (pendingDep) {
          await pendingDep;
        }
        const batch = writeBatch(db);
        batch.set(newRef, sanitizePurchasePayload(uid, newPayPur, now, now));

        if (targetSupplierUpdate && isValidFirestoreId(targetSupplierUpdate.id)) {
          batch.update(doc(db, 'users', uid, 'suppliers', targetSupplierUpdate.id), {
            balance: targetSupplierUpdate.balance,
            updatedAt: now
          });
        }

        await batch.commit();
      }, `users/${uid}/purchases/${newId}`, OperationType.CREATE);
    }
  }, [canUseCloud, safeFirestoreOperation, uid]);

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

      // 1. Apply to React state immediately
      setCategoriesDocs(finalCatsDocs);
      setCategories(finalCategories);
      setInventory(finalInventory);
      setCustomers(finalCustomers);
      setSuppliers(finalSuppliers);
      setInvoices(finalInvoices);
      setPurchases(finalPurchases);
      setNotifications(finalNotifications);
      setBusinessProfile(finalProfile);

      // 2. Persist immediately to localStorage
      try {
        localStorage.setItem('doctor_tools_categories_docs', JSON.stringify(finalCatsDocs));
        localStorage.setItem('doctor_tools_categories', JSON.stringify(finalCategories));
        localStorage.setItem('doctor_tools_inventory', JSON.stringify(finalInventory));
        localStorage.setItem('doctor_tools_customers', JSON.stringify(finalCustomers));
        localStorage.setItem('doctor_tools_suppliers', JSON.stringify(finalSuppliers));
        localStorage.setItem('doctor_tools_invoices', JSON.stringify(finalInvoices));
        localStorage.setItem('doctor_tools_purchases', JSON.stringify(finalPurchases));
        localStorage.setItem('doctor_tools_notifications', JSON.stringify(finalNotifications));
        localStorage.setItem('doctor_tools_profile', JSON.stringify(finalProfile));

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

      // 1. Clear React state immediately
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
      try {
        localStorage.setItem('doctor_tools_inventory', JSON.stringify([]));
        localStorage.setItem('doctor_tools_customers', JSON.stringify([]));
        localStorage.setItem('doctor_tools_suppliers', JSON.stringify([]));
        localStorage.setItem('doctor_tools_invoices', JSON.stringify([]));
        localStorage.setItem('doctor_tools_purchases', JSON.stringify([]));
        localStorage.setItem('doctor_tools_notifications', JSON.stringify([]));
        if (shouldResetCategories) {
          localStorage.setItem('doctor_tools_categories_docs', JSON.stringify([]));
          localStorage.setItem('doctor_tools_categories', JSON.stringify([]));
        }
        if (shouldResetProfile) {
          localStorage.setItem('doctor_tools_profile', JSON.stringify(defaultProfile));
        }
      } catch (e) {
        console.warn('LocalStorage reset warning:', e);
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

        const CHUNK_SIZE = 400;
        for (let i = 0; i < deleteOps.length; i += CHUNK_SIZE) {
          const batch = writeBatch(db);
          deleteOps.slice(i, i + CHUNK_SIZE).forEach((fn) => fn(batch));
          await batch.commit();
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
