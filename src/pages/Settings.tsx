import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '@/src/context/AuthContext';
import { useAppData } from '@/src/context/AppDataContext';
import { useTheme } from '@/src/context/ThemeContext';
import {
  Save,
  Store,
  Upload,
  Moon,
  Sun,
  Monitor,
  Check,
  Printer,
  Database,
  Download,
  FileUp,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Layers,
  Trash2,
  KeyRound,
  Users,
  Copy,
  Clock,
  Cloud,
} from 'lucide-react';
import { parseAndValidateBackup, type FullSystemBackup } from '@/src/utils/backup';
import ConfirmDeleteModal from '@/src/components/ConfirmDeleteModal';

type SettingsTab = 'profile' | 'backup' | 'appearance';

export default function Settings({ initialTab = 'profile' }: { initialTab?: SettingsTab }) {
  const { firebaseUser, isStoreAdmin } = useAuth();
  const {
    inventory,
    categories,
    customers,
    suppliers,
    invoices,
    purchases,
    businessProfile,
    syncStatus,
    isLiveSyncActive,
    lastSyncTime,
    lastSyncError,
    cloudStats,
    syncNow,
    storeAccessCode,
    storeMembers,
    updateStoreAccessCode,
    removeStoreMember,
    updateBusinessProfile,
    autoBackupEnabled,
    setAutoBackupEnabled,
    lastAutoBackupAt,
    exportFullBackup,
    restoreFullBackup,
    resetAllSystemData,
  } = useAppData();
  const { theme, isDarkMode, setTheme, toggleDarkMode } = useTheme();
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const backupFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // Backup & Restore state
  const [includePasswordInExport, setIncludePasswordInExport] = useState(false);
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(() => {
    try {
      return localStorage.getItem('doctor_tools_last_backup_at');
    } catch {
      return null;
    }
  });
  const [exportSuccessMsg, setExportSuccessMsg] = useState<string | null>(null);
  const [isDraggingBackup, setIsDraggingBackup] = useState(false);
  const [uploadedFileName, setUploadedFileName] = useState<string>('');
  const [uploadedFileSize, setUploadedFileSize] = useState<number>(0);
  const [parsedBackup, setParsedBackup] = useState<FullSystemBackup | null>(null);
  const [backupParseError, setBackupParseError] = useState<string | null>(null);
  const [restoreMode, setRestoreMode] = useState<'replace' | 'merge'>('replace');
  const [restorePasswordOpt, setRestorePasswordOpt] = useState(false);
  const [restoreThemeOpt, setRestoreThemeOpt] = useState(true);
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreStatusBanner, setRestoreStatusBanner] = useState<{
    type: 'success' | 'warning' | 'error';
    title: string;
    details: string;
  } | null>(null);

  const [newAccessCodeInput, setNewAccessCodeInput] = useState(storeAccessCode);
  const [isSavingAccessCode, setIsSavingAccessCode] = useState(false);
  const [accessCodeBanner, setAccessCodeBanner] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [isManualSyncing, setIsManualSyncing] = useState(false);
  const [manualSyncBanner, setManualSyncBanner] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const handleManualCloudSync = async () => {
    if (isManualSyncing || syncStatus === 'syncing') return;
    setManualSyncBanner(null);
    setIsManualSyncing(true);
    try {
      const res = await syncNow();
      if (res.success) {
        setManualSyncBanner({
          type: 'success',
          text:
            res.uploadedCount > 0
              ? `تمت المزامنة السحابية بنجاح وتم تحديث ${res.uploadedCount} سجل على السحابة.`
              : 'جميع بياناتك محدثة ومتزامنة لحظياً مع السحابة بنجاح.',
        });
      } else {
        setManualSyncBanner({
          type: 'error',
          text: res.error || 'تعذر إتمام المزامنة السحابية حالياً، يرجى المحاولة مرة أخرى.',
        });
      }
    } finally {
      setIsManualSyncing(false);
    }
  };

  useEffect(() => {
    setNewAccessCodeInput(storeAccessCode);
  }, [storeAccessCode]);

  const handleSaveAccessCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingAccessCode) return;
    setAccessCodeBanner(null);
    setIsSavingAccessCode(true);
    const res = await updateStoreAccessCode(newAccessCodeInput);
    setIsSavingAccessCode(false);
    if (res.success) {
      setAccessCodeBanner({ type: 'success', text: 'تم تحديث كود السيستم بنجاح.' });
    } else {
      setAccessCodeBanner({ type: 'error', text: res.error || 'تعذر حفظ الكود الجديد.' });
    }
  };

  const handleCopyAccessCode = () => {
    try {
      navigator.clipboard.writeText(storeAccessCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {}
  };

  const [profile, setProfile] = useState({
    businessName: businessProfile.name,
    phone: businessProfile.phone,
    address: businessProfile.address,
    description: businessProfile.description || '',
    logo: businessProfile.logo
  });

  useEffect(() => {
    setProfile({
      businessName: businessProfile.name,
      phone: businessProfile.phone,
      address: businessProfile.address,
      description: businessProfile.description || '',
      logo: businessProfile.logo
    });
  }, [businessProfile]);

  const handleProfileSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    updateBusinessProfile({
      name: profile.businessName,
      phone: profile.phone,
      address: profile.address,
      description: profile.description,
      logo: profile.logo
    });
  };

  const handleLogoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setProfile(prev => ({ ...prev, logo: reader.result as string }));
      };
      reader.readAsDataURL(file);
    }
  };



  const handleDownloadBackup = () => {
    setExportSuccessMsg(null);
    const backup = exportFullBackup({ includePassword: includePasswordInExport });
    const jsonString = JSON.stringify(backup, null, 2);
    const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);

    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}`;
    const fileName = `doctor-tools-backup-${stamp}.json`;

    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    setLastBackupAt(backup.exportedAt);
    setExportSuccessMsg(`تم تصدير النسخة الاحتياطية الكاملة بنجاح (${fileName}).`);
  };

  const processBackupFile = (file: File) => {
    setBackupParseError(null);
    setRestoreStatusBanner(null);
    setParsedBackup(null);
    setUploadedFileName(file.name);
    setUploadedFileSize(file.size);

    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const result = parseAndValidateBackup(text);
      if (!result.valid || !result.backup) {
        setBackupParseError(result.error || 'تعذر قراءة ملف النسخة الاحتياطية.');
        return;
      }
      setParsedBackup(result.backup);
      setRestorePasswordOpt(Boolean(result.backup.settings?.authPassword));
      setRestoreThemeOpt(Boolean(result.backup.settings?.theme));
    };
    reader.onerror = () => {
      setBackupParseError('حدث خطأ أثناء قراءة الملف من جهازك.');
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleBackupFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      processBackupFile(file);
    }
    e.target.value = '';
  };

  const handleBackupDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingBackup(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      processBackupFile(file);
    }
  };

  const handleConfirmRestore = async () => {
    if (!parsedBackup || isRestoring) return;
    setIsRestoring(true);
    setRestoreStatusBanner(null);

    try {
      const res = await restoreFullBackup(parsedBackup, restoreMode, {
        restorePassword: restorePasswordOpt,
      });

      if (restoreThemeOpt && parsedBackup.settings?.theme) {
        setTheme(parsedBackup.settings.theme);
      }

      const countsText = `${res.counts.inventoryCount} صنف، ${res.counts.categoriesCount} فئة، ${res.counts.customersCount} عميل، ${res.counts.suppliersCount} مورد، ${res.counts.invoicesCount} فاتورة، ${res.counts.purchasesCount} عملية شراء`;

      if (res.cloudSynced) {
        setRestoreStatusBanner({
          type: 'success',
          title: 'تمت استعادة النسخة الاحتياطية ومزامنتها سحابياً بنجاح!',
          details: `البيانات المفعّلة الآن في النظام: ${countsText}.`,
        });
      } else {
        setRestoreStatusBanner({
          type: 'warning',
          title: 'تمت استعادة البيانات محلياً في النظام',
          details: `البيانات المفعّلة الآن: ${countsText}. (تنبيه: تعذر الوصول إلى السحابة حالياً${res.cloudError ? `: ${res.cloudError}` : ''}).`,
        });
      }

      setParsedBackup(null);
      setUploadedFileName('');
      setUploadedFileSize(0);
    } catch (err) {
      setRestoreStatusBanner({
        type: 'error',
        title: 'حدث خطأ غير متوقع أثناء استعادة النسخة',
        details: err instanceof Error ? err.message : 'يرجى المحاولة مرة أخرى.',
      });
    } finally {
      setIsRestoring(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-extrabold text-[#0A041A] dark:text-[#F4F7FF] tracking-tight">الإعدادات</h2>
        <p className="mt-1 text-sm text-[#47516B] dark:text-[#A1ABCA]">إدارة بيانات النظام، النسخ الاحتياطي، المظهر وحسابات المستخدمين</p>
      </div>

      <div className="bg-white dark:bg-[#110E1E] rounded-2xl border border-[#E1EAF8] dark:border-[#25203B] shadow-sm flex flex-col md:flex-row overflow-hidden">
        
        {/* Sidebar for settings tabs */}
        <div className="w-full md:w-64 bg-[#F5F8FF] dark:bg-[#181429] border-b md:border-b-0 md:border-l border-[#E1EAF8] dark:border-[#25203B] p-3 md:p-4 flex flex-row md:flex-col gap-2 overflow-x-auto">
          <button 
            onClick={() => setActiveTab('profile')}
            className={`flex-1 md:flex-initial md:w-full flex items-center gap-2.5 px-4 py-2.5 md:py-3 rounded-xl text-xs md:text-sm font-bold transition-all cursor-pointer whitespace-nowrap border ${activeTab === 'profile' ? 'bg-[#5496FA] text-white border-[#5496FA] shadow-sm shadow-[#5496FA]/25' : 'bg-transparent border-transparent text-[#47516B] dark:text-[#A1ABCA] hover:bg-white dark:hover:bg-[#110E1E] hover:text-[#0A041A] dark:hover:text-[#F4F7FF]'}`}
          >
            <Store className="w-4 h-4 md:w-5 md:h-5 shrink-0" />
            <span>بيانات النظام</span>
          </button>

          <button 
            onClick={() => setActiveTab('backup')}
            className={`flex-1 md:flex-initial md:w-full flex items-center gap-2.5 px-4 py-2.5 md:py-3 rounded-xl text-xs md:text-sm font-bold transition-all cursor-pointer whitespace-nowrap border ${activeTab === 'backup' ? 'bg-[#5496FA] text-white border-[#5496FA] shadow-sm shadow-[#5496FA]/25' : 'bg-transparent border-transparent text-[#47516B] dark:text-[#A1ABCA] hover:bg-white dark:hover:bg-[#110E1E] hover:text-[#0A041A] dark:hover:text-[#F4F7FF]'}`}
          >
            <Database className="w-4 h-4 md:w-5 md:h-5 shrink-0" />
            <span>النسخ الاحتياطي والاستعادة</span>
          </button>
          
          <button 
            onClick={() => setActiveTab('appearance')}
            className={`flex-1 md:flex-initial md:w-full flex items-center gap-2.5 px-4 py-2.5 md:py-3 rounded-xl text-xs md:text-sm font-bold transition-all cursor-pointer whitespace-nowrap border ${activeTab === 'appearance' ? 'bg-[#5496FA] text-white border-[#5496FA] shadow-sm shadow-[#5496FA]/25' : 'bg-transparent border-transparent text-[#47516B] dark:text-[#A1ABCA] hover:bg-white dark:hover:bg-[#110E1E] hover:text-[#0A041A] dark:hover:text-[#F4F7FF]'}`}
          >
            <Moon className="w-4 h-4 md:w-5 md:h-5 shrink-0" />
            <span>المظهر والوضع الداكن</span>
          </button>
        </div>

        {/* Setting Content */}
        <div className="flex-1 p-4 md:p-8">

          {activeTab === 'backup' && (
            <div className="max-w-4xl space-y-6">
              <div className="border-b border-[#E1EAF8] dark:border-[#25203B] pb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <h3 className="text-lg font-extrabold text-[#0A041A] dark:text-[#F4F7FF] flex items-center gap-2">
                    <Database className="w-5 h-5 text-[#2E74E8] dark:text-[#5496FA]" />
                    <span>النسخ الاحتياطي الكامل والاستعادة</span>
                  </h3>
                  <p className="text-xs sm:text-sm text-[#47516B] dark:text-[#A1ABCA] mt-1">
                    صدّر نسخة احتياطية شاملة لكل بيانات النظام (المخزون، الفئات، العملاء، الموردين، الفواتير، المشتريات، الإعدادات، والشعار) أو ارفع نسخة سابقة لاستعادتها بالكامل محلياً وسحابياً.
                  </p>
                </div>
                {lastBackupAt && (
                  <div className="bg-[#EEF4FE] dark:bg-[#181429] border border-[#D4E1F5] dark:border-[#2E284A] text-[#0A041A] dark:text-[#F4F7FF] px-3 py-2 rounded-xl text-xs font-bold shrink-0 tabular-nums">
                    آخر نسخة: <span dir="ltr" className="text-[#2E74E8] dark:text-[#5496FA]">{new Date(lastBackupAt).toLocaleString('ar-EG')}</span>
                  </div>
                )}
              </div>

              {/* Current Live System Stats */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <div className="bg-[#F5F8FF] dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#25203B] rounded-xl p-3 text-center">
                  <p className="text-[11px] font-bold text-[#47516B] dark:text-[#A1ABCA]">الأصناف</p>
                  <p className="text-xl font-extrabold text-[#0A041A] dark:text-[#F4F7FF] mt-1 tabular-nums">{inventory.length}</p>
                </div>
                <div className="bg-[#F5F8FF] dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#25203B] rounded-xl p-3 text-center">
                  <p className="text-[11px] font-bold text-[#47516B] dark:text-[#A1ABCA]">الفئات</p>
                  <p className="text-xl font-extrabold text-[#0A041A] dark:text-[#F4F7FF] mt-1 tabular-nums">{categories.length}</p>
                </div>
                <div className="bg-[#F5F8FF] dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#25203B] rounded-xl p-3 text-center">
                  <p className="text-[11px] font-bold text-[#47516B] dark:text-[#A1ABCA]">العملاء</p>
                  <p className="text-xl font-extrabold text-[#0A041A] dark:text-[#F4F7FF] mt-1 tabular-nums">{customers.length}</p>
                </div>
                <div className="bg-[#F5F8FF] dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#25203B] rounded-xl p-3 text-center">
                  <p className="text-[11px] font-bold text-[#47516B] dark:text-[#A1ABCA]">الموردون</p>
                  <p className="text-xl font-extrabold text-[#0A041A] dark:text-[#F4F7FF] mt-1 tabular-nums">{suppliers.length}</p>
                </div>
                <div className="bg-[#F5F8FF] dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#25203B] rounded-xl p-3 text-center">
                  <p className="text-[11px] font-bold text-[#47516B] dark:text-[#A1ABCA]">الفواتير</p>
                  <p className="text-xl font-extrabold text-[#0A041A] dark:text-[#F4F7FF] mt-1 tabular-nums">{invoices.length}</p>
                </div>
                <div className="bg-[#F5F8FF] dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#25203B] rounded-xl p-3 text-center">
                  <p className="text-[11px] font-bold text-[#47516B] dark:text-[#A1ABCA]">المشتريات</p>
                  <p className="text-xl font-extrabold text-[#0A041A] dark:text-[#F4F7FF] mt-1 tabular-nums">{purchases.length}</p>
                </div>
              </div>



              {/* Live Cloud Sync Card */}
              <div className="bg-white dark:bg-[#110E1E] border border-[#E1EAF8] dark:border-[#25203B] rounded-2xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <h4 className="font-extrabold text-base text-[#0A041A] dark:text-[#F4F7FF] flex items-center gap-2">
                      <Cloud className="w-5 h-5 text-[#2E74E8] dark:text-[#5496FA]" />
                      <span>المزامنة السحابية الحية</span>
                    </h4>
                    <p className="text-xs text-[#47516B] dark:text-[#A1ABCA] leading-relaxed">
                      {isLiveSyncActive
                        ? 'المزامنة السحابية مفعلة وتعمل تلقائياً فور أي إضافة أو تعديل أو حذف على جميع أجهزتك المرتبطة.'
                        : 'النظام يعمل حالياً بالوضع المحلي؛ سجّل الدخول بحساب Google لتفعيل المزامنة السحابية الفورية.'}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleManualCloudSync}
                    disabled={!isLiveSyncActive || isManualSyncing || syncStatus === 'syncing'}
                    className="px-5 py-2.5 bg-[#5496FA] hover:bg-[#3B82F6] text-white rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-sm shadow-[#5496FA]/25 transition-colors cursor-pointer border-none disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
                  >
                    <RefreshCw className={`w-4 h-4 ${isManualSyncing || syncStatus === 'syncing' ? 'animate-spin' : ''}`} />
                    <span>{isManualSyncing || syncStatus === 'syncing' ? 'جاري المزامنة...' : 'مزامنة الآن'}</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-[#E1EAF8] dark:border-[#25203B] text-xs font-bold tabular-nums">
                  <span
                    className={`px-2.5 py-1 rounded-lg ${
                      !isLiveSyncActive
                        ? 'bg-[#E1EAF8] dark:bg-[#181429] text-[#47516B] dark:text-[#A1ABCA]'
                        : syncStatus === 'error'
                        ? 'bg-[#FEF2F2] dark:bg-red-950/30 text-[#DC2626] dark:text-red-400'
                        : syncStatus === 'syncing'
                        ? 'bg-[#EEF4FE] dark:bg-[#181429] text-[#2E74E8] dark:text-[#5496FA]'
                        : 'bg-[#0F9D6E]/15 text-[#0F9D6E] dark:text-emerald-400'
                    }`}
                  >
                    {!isLiveSyncActive
                      ? 'وضع محلي فقط'
                      : syncStatus === 'error'
                      ? 'تعذر الاتصال بالسحابة'
                      : syncStatus === 'syncing'
                      ? 'جاري المزامنة...'
                      : 'متصل ومُزامن لحظياً'}
                  </span>

                  {firebaseUser?.email && (
                    <span className="text-[#47516B] dark:text-[#A1ABCA]">
                      الحساب:{' '}
                      <span dir="ltr" className="text-[#0A041A] dark:text-[#F4F7FF]">
                        {firebaseUser.email}
                      </span>
                    </span>
                  )}

                  {lastSyncTime && (
                    <span className="text-[#47516B] dark:text-[#A1ABCA]">
                      آخر مزامنة:{' '}
                      <span dir="ltr" className="text-[#2E74E8] dark:text-[#5496FA]">
                        {lastSyncTime.toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' })}
                      </span>
                    </span>
                  )}
                </div>

                {cloudStats && isLiveSyncActive && (
                  <div className="text-[11px] font-semibold text-[#47516B] dark:text-[#A1ABCA] bg-[#F5F8FF] dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#25203B] rounded-xl px-3.5 py-2.5 tabular-nums">
                    المحفوظ على السحابة حالياً:{' '}
                    <span className="text-[#0A041A] dark:text-[#F4F7FF] font-bold">
                      {cloudStats.inventory} صنف • {cloudStats.customers} عميل • {cloudStats.suppliers} مورد • {cloudStats.invoices} فاتورة • {cloudStats.purchases} شراء
                    </span>
                  </div>
                )}

                {manualSyncBanner && (
                  <div
                    className={`p-3 rounded-xl border text-xs font-bold flex items-center gap-2 ${
                      manualSyncBanner.type === 'success'
                        ? 'bg-[#ECFDF5] dark:bg-emerald-950/30 border-[#A7F3D0] dark:border-emerald-900/50 text-[#0B7A55] dark:text-emerald-300'
                        : 'bg-[#FEF2F2] dark:bg-red-950/30 border-[#FECACA] dark:border-red-900/50 text-[#DC2626] dark:text-red-300'
                    }`}
                  >
                    {manualSyncBanner.type === 'success' ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : (
                      <XCircle className="w-4 h-4 shrink-0" />
                    )}
                    <span>{manualSyncBanner.text}</span>
                  </div>
                )}

                {!manualSyncBanner && syncStatus === 'error' && lastSyncError && (
                  <div className="p-3 rounded-xl border bg-[#FEF2F2] dark:bg-red-950/30 border-[#FECACA] dark:border-red-900/50 text-[#DC2626] dark:text-red-300 text-xs font-bold flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      {lastSyncError.toLowerCase().includes('quota') || lastSyncError.toLowerCase().includes('resource-exhausted')
                        ? 'تم الوصول إلى الحد اليومي المؤقت لقاعدة البيانات السحابية، سيتم حفظ التغييرات محلياً ومزامنتها تلقائياً فور توفر الحصة.'
                        : `تعذر المزامنة السحابية: ${lastSyncError}`}
                    </span>
                  </div>
                )}
              </div>

              {/* Store Access Code & Authorized Accounts Card (Admin Only) */}
              {isStoreAdmin && (
                <div className="bg-[#F5F8FF] dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#25203B] rounded-2xl p-5 space-y-4">
                  <div className="space-y-1">
                    <h4 className="font-extrabold text-base text-[#0A041A] dark:text-[#F4F7FF] flex items-center gap-2">
                      <KeyRound className="w-5 h-5 text-[#2E74E8] dark:text-[#5496FA]" />
                      <span>كود السيستم وربط أي جهاز أو حساب Google</span>
                    </h4>
                    <p className="text-xs text-[#47516B] dark:text-[#A1ABCA] leading-relaxed">
                      يمكن لأي شخص الدخول بأي حساب Google على أي جهاز والوصول الفوري لنفس بيانات السيستم والمزامنة الحية بمجرد إدخال هذا الكود مرة واحدة فقط.
                    </p>
                  </div>

                  <form onSubmit={handleSaveAccessCode} className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
                    <div className="flex-1 flex items-center gap-2 bg-white dark:bg-[#110E1E] border border-[#D4E1F5] dark:border-[#2E284A] rounded-xl px-3.5 py-2">
                      <input
                        type="text"
                        dir="ltr"
                        value={newAccessCodeInput}
                        onChange={(e) => setNewAccessCodeInput(e.target.value)}
                        placeholder="أدخل كود السيستم (4 أحرف على الأقل)"
                        minLength={4}
                        maxLength={32}
                        className="flex-1 bg-transparent border-none outline-none text-sm font-extrabold tracking-wider text-[#0A041A] dark:text-[#F4F7FF]"
                      />
                      <button
                        type="button"
                        onClick={handleCopyAccessCode}
                        className="px-2.5 py-1.5 rounded-lg bg-[#EEF4FE] dark:bg-[#181429] text-[#2E74E8] dark:text-[#5496FA] text-xs font-bold flex items-center gap-1 cursor-pointer border-none"
                      >
                        {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedCode ? 'تم النسخ' : 'نسخ'}</span>
                      </button>
                    </div>
                    <button
                      type="submit"
                      disabled={isSavingAccessCode || newAccessCodeInput.trim() === storeAccessCode}
                      className="px-5 py-2.5 bg-[#0A041A] dark:bg-[#5496FA] hover:bg-[#1C1730] dark:hover:bg-[#3B82F6] text-white rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer border-none disabled:opacity-50"
                    >
                      <Save className="w-4 h-4" />
                      <span>{isSavingAccessCode ? 'جاري الحفظ...' : 'تغيير الكود'}</span>
                    </button>
                  </form>

                  {accessCodeBanner && (
                    <div
                      className={`p-3 rounded-xl border text-xs font-bold flex items-center gap-2 ${
                        accessCodeBanner.type === 'success'
                          ? 'bg-[#ECFDF5] dark:bg-emerald-950/30 border-[#A7F3D0] dark:border-emerald-900/50 text-[#0B7A55] dark:text-emerald-300'
                          : 'bg-[#FEF2F2] dark:bg-red-950/30 border-[#FECACA] dark:border-red-900/50 text-[#DC2626] dark:text-red-300'
                      }`}
                    >
                      {accessCodeBanner.type === 'success' ? (
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                      ) : (
                        <XCircle className="w-4 h-4 shrink-0" />
                      )}
                      <span>{accessCodeBanner.text}</span>
                    </div>
                  )}

                  {storeMembers.length > 0 && (
                    <div className="pt-3 border-t border-[#E1EAF8] dark:border-[#25203B] space-y-2">
                      <p className="text-xs font-bold text-[#0A041A] dark:text-[#F4F7FF] flex items-center gap-1.5">
                        <Users className="w-4 h-4 text-[#2E74E8] dark:text-[#5496FA]" />
                        <span>الحسابات المرتبطة بالمتجر ({storeMembers.length})</span>
                      </p>
                      <div className="space-y-2">
                        {storeMembers.map((member) => (
                          <div
                            key={member.uid}
                            className="flex items-center justify-between gap-3 bg-white dark:bg-[#110E1E] border border-[#E1EAF8] dark:border-[#25203B] rounded-xl px-3.5 py-2.5"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-[#0A041A] dark:text-[#F4F7FF] truncate">{member.displayName}</p>
                              <p dir="ltr" className="text-[11px] text-[#47516B] dark:text-[#A1ABCA] truncate text-right">{member.email}</p>
                            </div>
                            <button
                              type="button"
                              onClick={() => removeStoreMember(member.uid)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#FEF2F2] dark:bg-red-950/30 hover:bg-[#FEE2E2] text-[#DC2626] dark:text-red-400 text-xs font-bold flex items-center gap-1 cursor-pointer border-none shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>إلغاء</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Auto Backup Every 12 Hours Card */}
              <div className="bg-[#EEF4FE]/70 dark:bg-[#181429] border border-[#5496FA]/35 rounded-2xl p-5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <h4 className="font-bold text-base text-[#0A041A] dark:text-[#F4F7FF] flex items-center gap-2">
                      <Clock className="w-5 h-5 text-[#2E74E8] dark:text-[#5496FA]" />
                      <span>النسخ الاحتياطي التلقائي كل 12 ساعة</span>
                    </h4>
                    <p className="text-xs text-[#47516B] dark:text-[#A1ABCA] leading-relaxed">
                      يقوم النظام تلقائياً بتحميل ملف نسخة احتياطية كاملة (<span dir="ltr">.json</span>) على جهازك كل 12 ساعة بدون تدخل منك، وفور فتح السيستم إذا مرت 12 ساعة على آخر نسخة.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setAutoBackupEnabled(!autoBackupEnabled)}
                    dir="ltr"
                    role="switch"
                    aria-checked={autoBackupEnabled}
                    aria-label="تفعيل النسخ الاحتياطي التلقائي كل 12 ساعة"
                    className={`relative inline-flex h-8 w-15 shrink-0 cursor-pointer rounded-full p-1 transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-[#5496FA] focus:ring-offset-2 border-none ${
                      autoBackupEnabled ? 'bg-[#0F9D6E]' : 'bg-[#CBD5E1] dark:bg-[#2E284A]'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-md transition-transform duration-200 ease-in-out ${
                        autoBackupEnabled ? 'translate-x-7' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-[#D4E1F5] dark:border-[#2E284A] text-xs font-bold tabular-nums">
                  <span className={`px-2.5 py-1 rounded-lg ${autoBackupEnabled ? 'bg-[#0F9D6E]/15 text-[#0F9D6E] dark:text-emerald-400' : 'bg-[#E1EAF8] dark:bg-[#110E1E] text-[#47516B] dark:text-[#A1ABCA]'}`}>
                    {autoBackupEnabled ? 'مفعّل (كل 12 ساعة)' : 'متوقف مؤقتاً'}
                  </span>
                  {lastAutoBackupAt && (
                    <span className="text-[#47516B] dark:text-[#A1ABCA]">
                      آخر نسخة تلقائية:{' '}
                      <span dir="ltr" className="text-[#0A041A] dark:text-[#F4F7FF]">
                        {new Date(lastAutoBackupAt).toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' })}
                      </span>
                    </span>
                  )}
                  {autoBackupEnabled && lastAutoBackupAt && (
                    <span className="text-[#47516B] dark:text-[#A1ABCA]">
                      النسخة القادمة:{' '}
                      <span dir="ltr" className="text-[#2E74E8] dark:text-[#5496FA]">
                        {new Date(new Date(lastAutoBackupAt).getTime() + 12 * 60 * 60 * 1000).toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' })}
                      </span>
                    </span>
                  )}
                </div>
              </div>

              {/* Section 1: Export Full Backup */}
              <div className="bg-[#F5F8FF] dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#25203B] rounded-2xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                  <div className="space-y-1">
                    <h4 className="font-bold text-base text-[#0A041A] dark:text-[#F4F7FF] flex items-center gap-2">
                      <Download className="w-5 h-5 text-[#2E74E8] dark:text-[#5496FA]" />
                      <span>1. تحميل نسخة احتياطية كاملة</span>
                    </h4>
                    <p className="text-xs text-[#47516B] dark:text-[#A1ABCA]">
                      يحفظ ملف JSON واحد يحتوي على كامل المخزون، الحسابات، الفواتير، عروض الأسعار، سجل السداد، الموردين، بيانات النظام والشعار، وإعدادات المظهر.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleDownloadBackup}
                    className="px-5 py-3 bg-[#0A041A] dark:bg-[#5496FA] hover:bg-[#1C1730] dark:hover:bg-[#3B82F6] text-white rounded-xl font-bold text-sm flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer shrink-0 border-none"
                  >
                    <Download className="w-4 h-4 text-[#FAB55A] dark:text-white" />
                    <span>تصدير وتحميل النسخة الآن</span>
                  </button>
                </div>

                <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#47516B] dark:text-[#A1ABCA] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={includePasswordInExport}
                    onChange={(e) => setIncludePasswordInExport(e.target.checked)}
                    className="w-4 h-4 rounded border-[#CBD5E1] text-[#2E74E8] dark:text-[#5496FA]"
                  />
                  <span>تضمين كلمة مرور تسجيل الدخول الحالية داخل ملف النسخة الاحتياطية</span>
                </label>

                {exportSuccessMsg && (
                  <div className="p-3.5 bg-[#ECFDF5] dark:bg-emerald-950/30 border border-[#A7F3D0] dark:border-emerald-900/50 rounded-xl text-xs font-bold text-[#0B7A55] dark:text-emerald-300 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{exportSuccessMsg}</span>
                  </div>
                )}
              </div>

              {/* Section 2: Upload & Restore Backup */}
              <div className="bg-white dark:bg-[#110E1E] border border-[#E1EAF8] dark:border-[#25203B] rounded-2xl p-5 space-y-4">
                <div className="space-y-1">
                  <h4 className="font-bold text-base text-[#0A041A] dark:text-[#F4F7FF] flex items-center gap-2">
                    <FileUp className="w-5 h-5 text-[#2E74E8] dark:text-[#5496FA]" />
                    <span>2. رفع واستعادة نسخة احتياطية</span>
                  </h4>
                  <p className="text-xs text-[#47516B] dark:text-[#A1ABCA]">
                    ارفع ملف النسخة الاحتياطية (<span dir="ltr">.json</span>) لمعاينة محتوياته أولاً، ثم ضبط جميع بيانات النظام وحفظها تلقائياً في السحابة.
                  </p>
                </div>

                <input
                  ref={backupFileInputRef}
                  type="file"
                  accept=".json,application/json"
                  onChange={handleBackupFileInputChange}
                  className="hidden"
                />

                {/* Drag & Drop Zone */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingBackup(true);
                  }}
                  onDragLeave={() => setIsDraggingBackup(false)}
                  onDrop={handleBackupDrop}
                  onClick={() => backupFileInputRef.current?.click()}
                  className={`border-2 border-dashed rounded-2xl p-6 sm:p-8 text-center transition-all cursor-pointer ${
                    isDraggingBackup
                      ? 'border-[#5496FA] bg-[#EEF4FE] dark:bg-[#181429]'
                      : 'border-[#D4E1F5] dark:border-[#2E284A] bg-[#F5F8FF] dark:bg-[#181429]/70 hover:border-[#5496FA] hover:bg-[#EEF4FE]/70 dark:hover:bg-[#181429]'
                  }`}
                >
                  <div className="w-12 h-12 rounded-2xl bg-[#EEF4FE] dark:bg-[#110E1E] border border-[#D4E1F5] dark:border-[#2E284A] text-[#2E74E8] dark:text-[#5496FA] flex items-center justify-center mx-auto mb-3">
                    <Upload className="w-6 h-6" />
                  </div>
                  <p className="font-bold text-sm text-[#0A041A] dark:text-[#F4F7FF]">
                    اسحب ملف النسخة الاحتياطية وأفلته هنا، أو اضغط لاختيار الملف
                  </p>
                  <p className="text-xs text-[#78839E] dark:text-[#A1ABCA] mt-1">
                    يدعم ملفات النسخ الاحتياطي بصيغة JSON (مثل <span dir="ltr">doctor-tools-backup-*.json</span>)
                  </p>
                </div>

                {/* Parse Error */}
                {backupParseError && (
                  <div className="p-4 bg-[#FEF2F2] dark:bg-red-950/30 border border-[#FECACA] dark:border-red-900/50 rounded-xl text-xs font-bold text-[#DC2626] dark:text-red-300 flex items-center gap-2.5">
                    <XCircle className="w-5 h-5 shrink-0" />
                    <span>{backupParseError}</span>
                  </div>
                )}

                {/* Restore Result Banner */}
                {restoreStatusBanner && (
                  <div
                    className={`p-4 rounded-xl border flex items-start gap-3 ${
                      restoreStatusBanner.type === 'success'
                        ? 'bg-[#ECFDF5] dark:bg-emerald-950/30 border-[#A7F3D0] dark:border-emerald-900/50 text-[#0B7A55] dark:text-emerald-300'
                        : restoreStatusBanner.type === 'warning'
                        ? 'bg-[#FAB55A]/15 border-[#FAB55A]/50 text-[#0A041A] dark:text-[#FAB55A]'
                        : 'bg-[#FEF2F2] dark:bg-red-950/30 border-[#FECACA] dark:border-red-900/50 text-[#DC2626] dark:text-red-300'
                    }`}
                  >
                    {restoreStatusBanner.type === 'success' ? (
                      <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
                    ) : restoreStatusBanner.type === 'warning' ? (
                      <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-[#FAB55A]" />
                    ) : (
                      <XCircle className="w-5 h-5 shrink-0 mt-0.5" />
                    )}
                    <div className="space-y-1">
                      <p className="font-bold text-sm">{restoreStatusBanner.title}</p>
                      <p className="text-xs">{restoreStatusBanner.details}</p>
                    </div>
                  </div>
                )}

                {/* Backup Preview & Confirmation Panel */}
                {parsedBackup && (
                  <div className="bg-[#F5F8FF] dark:bg-[#181429] border border-[#5496FA]/40 rounded-2xl p-5 space-y-5">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-[#E1EAF8] dark:border-[#2E284A] pb-3">
                      <div>
                        <p className="text-sm font-extrabold text-[#0A041A] dark:text-[#F4F7FF]">
                          معاينة النسخة المرفوعة: <span dir="ltr" className="text-[#2E74E8] dark:text-[#5496FA]">{uploadedFileName}</span>
                        </p>
                        <p className="text-xs text-[#47516B] dark:text-[#A1ABCA] mt-0.5 tabular-nums">
                          النشاط: <strong>{parsedBackup.data.businessProfile.name}</strong> • تاريخ النسخة:{' '}
                          <span dir="ltr">{new Date(parsedBackup.exportedAt).toLocaleString('ar-EG')}</span> • الحجم:{' '}
                          <span dir="ltr">{(uploadedFileSize / 1024).toFixed(1)} KB</span>
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setParsedBackup(null);
                          setUploadedFileName('');
                        }}
                        className="text-xs font-bold text-[#47516B] dark:text-[#A1ABCA] hover:text-[#DC2626] bg-transparent border-none cursor-pointer self-start sm:self-center"
                      >
                        إلغاء الملف
                      </button>
                    </div>

                    {/* Preview Counts */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
                      <div className="bg-white dark:bg-[#110E1E] border border-[#E1EAF8] dark:border-[#25203B] rounded-xl p-2.5 text-center">
                        <p className="text-[11px] font-bold text-[#47516B] dark:text-[#A1ABCA]">الأصناف</p>
                        <p className="text-lg font-extrabold text-[#2E74E8] dark:text-[#5496FA] tabular-nums">{parsedBackup.summary.inventoryCount}</p>
                      </div>
                      <div className="bg-white dark:bg-[#110E1E] border border-[#E1EAF8] dark:border-[#25203B] rounded-xl p-2.5 text-center">
                        <p className="text-[11px] font-bold text-[#47516B] dark:text-[#A1ABCA]">الفئات</p>
                        <p className="text-lg font-extrabold text-[#2E74E8] dark:text-[#5496FA] tabular-nums">{parsedBackup.summary.categoriesCount}</p>
                      </div>
                      <div className="bg-white dark:bg-[#110E1E] border border-[#E1EAF8] dark:border-[#25203B] rounded-xl p-2.5 text-center">
                        <p className="text-[11px] font-bold text-[#47516B] dark:text-[#A1ABCA]">العملاء</p>
                        <p className="text-lg font-extrabold text-[#2E74E8] dark:text-[#5496FA] tabular-nums">{parsedBackup.summary.customersCount}</p>
                      </div>
                      <div className="bg-white dark:bg-[#110E1E] border border-[#E1EAF8] dark:border-[#25203B] rounded-xl p-2.5 text-center">
                        <p className="text-[11px] font-bold text-[#47516B] dark:text-[#A1ABCA]">الموردون</p>
                        <p className="text-lg font-extrabold text-[#2E74E8] dark:text-[#5496FA] tabular-nums">{parsedBackup.summary.suppliersCount}</p>
                      </div>
                      <div className="bg-white dark:bg-[#110E1E] border border-[#E1EAF8] dark:border-[#25203B] rounded-xl p-2.5 text-center">
                        <p className="text-[11px] font-bold text-[#47516B] dark:text-[#A1ABCA]">الفواتير</p>
                        <p className="text-lg font-extrabold text-[#2E74E8] dark:text-[#5496FA] tabular-nums">{parsedBackup.summary.invoicesCount}</p>
                      </div>
                      <div className="bg-white dark:bg-[#110E1E] border border-[#E1EAF8] dark:border-[#25203B] rounded-xl p-2.5 text-center">
                        <p className="text-[11px] font-bold text-[#47516B] dark:text-[#A1ABCA]">المشتريات</p>
                        <p className="text-lg font-extrabold text-[#2E74E8] dark:text-[#5496FA] tabular-nums">{parsedBackup.summary.purchasesCount}</p>
                      </div>
                      <div className="bg-white dark:bg-[#110E1E] border border-[#E1EAF8] dark:border-[#25203B] rounded-xl p-2.5 text-center col-span-2 sm:col-span-1">
                        <p className="text-[11px] font-bold text-[#47516B] dark:text-[#A1ABCA]">الإشعارات</p>
                        <p className="text-lg font-extrabold text-[#2E74E8] dark:text-[#5496FA] tabular-nums">{parsedBackup.summary.notificationsCount}</p>
                      </div>
                    </div>

                    {/* Restore Mode Choice */}
                    <div className="space-y-2.5">
                      <label className="text-xs font-bold text-[#0A041A] dark:text-[#F4F7FF] block">اختر طريقة استعادة البيانات:</label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <button
                          type="button"
                          onClick={() => setRestoreMode('replace')}
                          className={`p-4 rounded-xl border text-right transition-all cursor-pointer ${
                            restoreMode === 'replace'
                              ? 'border-[#5496FA] bg-[#EEF4FE] dark:bg-[#110E1E] ring-2 ring-[#5496FA]/25'
                              : 'border-[#E1EAF8] dark:border-[#25203B] bg-white dark:bg-[#110E1E] hover:bg-[#EEF4FE]/50 dark:hover:bg-[#181429]'
                          }`}
                        >
                          <div className="flex items-center justify-between mb-1">
                            <span className="font-bold text-sm text-[#0A041A] dark:text-[#F4F7FF] flex items-center gap-1.5">
                              <ShieldAlert className="w-4 h-4 text-[#2E74E8] dark:text-[#5496FA]" />
                              <span>استعادة كاملة (استبدال شامل)</span>
                            </span>
                            {restoreMode === 'replace' && (
                              <span className="w-5 h-5 rounded-full bg-[#5496FA] text-white flex items-center justify-center">
                                <Check className="w-3 h-3 stroke-[3]" />
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[#47516B] dark:text-[#A1ABCA]">
                            يضبط النظام بالكامل ليطابق النسخة المرفوعة 100% (يستبدل البيانات الحالية محلياً وفي السحابة).
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={() => setRestoreMode('merge')}
                          className={`p-4 rounded-xl border text-right transition-all cursor-pointer ${
                            restoreMode === 'merge'
                              ? 'border-[#5496FA] bg-[#EEF4FE] dark:bg-[#110E1E] ring-2 ring-[#5496FA]/25'
                              : 'border-[#E1EAF8] dark:border-[#25203B] bg-white dark:bg-[#110E1E] hover:bg-[#EEF4FE]/50 dark:hover:bg-[#181429]'
                          }`}
                        >
                          <div className="flex items-center justify-between mb-1">
                            <span className="font-bold text-sm text-[#0A041A] dark:text-[#F4F7FF] flex items-center gap-1.5">
                              <Layers className="w-4 h-4 text-[#FAB55A]" />
                              <span>دمج ذكي مع البيانات الحالية</span>
                            </span>
                            {restoreMode === 'merge' && (
                              <span className="w-5 h-5 rounded-full bg-[#5496FA] text-white flex items-center justify-center">
                                <Check className="w-3 h-3 stroke-[3]" />
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[#47516B] dark:text-[#A1ABCA]">
                            يحافظ على البيانات الحالية ويضيف أو يحدّث السجلات الموجودة في النسخة الاحتياطية بدون حذف.
                          </p>
                        </button>
                      </div>
                    </div>

                    {/* Optional settings toggles */}
                    <div className="flex flex-wrap gap-4">
                      {parsedBackup.settings?.theme && (
                        <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#47516B] dark:text-[#A1ABCA] cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={restoreThemeOpt}
                            onChange={(e) => setRestoreThemeOpt(e.target.checked)}
                            className="w-4 h-4 rounded border-[#CBD5E1] text-[#2E74E8] dark:text-[#5496FA]"
                          />
                          <span>تطبيق إعدادات المظهر ({parsedBackup.settings.theme}) من النسخة</span>
                        </label>
                      )}
                      {parsedBackup.settings?.authPassword && (
                        <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#47516B] dark:text-[#A1ABCA] cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={restorePasswordOpt}
                            onChange={(e) => setRestorePasswordOpt(e.target.checked)}
                            className="w-4 h-4 rounded border-[#CBD5E1] text-[#2E74E8] dark:text-[#5496FA]"
                          />
                          <span>استعادة كلمة مرور الدخول من النسخة</span>
                        </label>
                      )}
                    </div>

                    {restoreMode === 'replace' && (
                      <div className="p-3 bg-[#FAB55A]/15 border border-[#FAB55A]/40 rounded-xl text-xs text-[#0A041A] dark:text-[#FAB55A] flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0 text-[#B0650B] dark:text-[#FAB55A]" />
                        <span>
                          تنبيه: وضع الاستبدال الشامل سيستبدل جميع البيانات الحالية في النظام ببيانات النسخة المرفوعة. يُفضّل تحميل نسخة احتياطية حالية أولاً إذا كنت تحتاج البيانات الموجودة الآن.
                        </span>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      <button
                        type="button"
                        onClick={handleConfirmRestore}
                        disabled={isRestoring}
                        className="px-6 py-3 bg-[#5496FA] hover:bg-[#3B82F6] text-white rounded-xl font-bold text-sm flex items-center gap-2 shadow-sm shadow-[#5496FA]/25 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed border-none"
                      >
                        <RefreshCw className={`w-4 h-4 ${isRestoring ? 'animate-spin' : ''}`} />
                        <span>{isRestoring ? 'جاري استعادة البيانات وضبط النظام...' : 'تأكيد واستعادة النسخة الآن'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isRestoring}
                        onClick={() => {
                          setParsedBackup(null);
                          setUploadedFileName('');
                        }}
                        className="px-4 py-3 bg-white dark:bg-[#110E1E] border border-[#E1EAF8] dark:border-[#2E284A] hover:bg-[#EEF4FE] dark:hover:bg-[#201B36] text-[#47516B] dark:text-[#A1ABCA] rounded-xl font-bold text-sm transition-colors cursor-pointer disabled:opacity-60"
                      >
                        إلغاء
                      </button>
                    </div>
                  </div>
                )}
              </div>

            </div>
          )}
          
          {activeTab === 'appearance' && (
            <div className="max-w-2xl space-y-6">
              <div className="border-b border-[#E1EAF8] dark:border-[#25203B] pb-3">
                <h3 className="text-lg font-extrabold text-[#0A041A] dark:text-[#F4F7FF]">المظهر وإعدادات العرض</h3>
                <p className="text-xs sm:text-sm text-[#47516B] dark:text-[#A1ABCA] mt-1">
                  خصص مظهر التطبيق وفعّل الوضع الداكن (Dark Mode) لحماية عينيك وتحسين تجربة الاستخدام في الإضاءة المنخفضة.
                </p>
              </div>

              {/* Quick Toggle Switch Banner */}
              <div className="bg-[#F5F8FF] dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#25203B] rounded-2xl p-4 sm:p-5 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3.5">
                  <div className={`w-11 h-11 rounded-xl flex items-center justify-center transition-colors shrink-0 ${isDarkMode ? 'bg-[#5496FA] text-white shadow-md shadow-[#5496FA]/25' : 'bg-[#FAB55A] text-[#0A041A]'}`}>
                    {isDarkMode ? <Moon className="w-5 h-5" /> : <Sun className="w-5 h-5" />}
                  </div>
                  <div>
                    <h4 className="font-bold text-sm sm:text-base text-[#0A041A] dark:text-[#F4F7FF]">الوضع الداكن (Dark Mode)</h4>
                    <p className="text-xs text-[#47516B] dark:text-[#A1ABCA] mt-0.5">
                      {isDarkMode ? 'الوضع الداكن مفعّل ومريح للعين' : 'الوضع الفاتح مفعّل حالياً'}
                    </p>
                  </div>
                </div>

                {/* Switch Toggle Button with RTL-proof positioning */}
                <button
                  type="button"
                  onClick={toggleDarkMode}
                  dir="ltr"
                  role="switch"
                  aria-checked={isDarkMode}
                  aria-label="تبديل الوضع الداكن"
                  className={`relative inline-flex h-8 w-15 shrink-0 cursor-pointer rounded-full p-1 transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-[#5496FA] focus:ring-offset-2 border-none ${
                    isDarkMode ? 'bg-[#5496FA]' : 'bg-[#CBD5E1]'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-flex h-6 w-6 transform items-center justify-center rounded-full bg-white shadow-md transition-transform duration-200 ease-in-out ${
                      isDarkMode ? 'translate-x-7' : 'translate-x-0'
                    }`}
                  >
                    {isDarkMode ? (
                      <Moon className="w-3.5 h-3.5 text-[#2E74E8] dark:text-[#5496FA]" />
                    ) : (
                      <Sun className="w-3.5 h-3.5 text-[#FAB55A]" />
                    )}
                  </span>
                </button>
              </div>

              {/* Theme Mode Selection Cards */}
              <div className="space-y-3">
                <label className="text-sm font-bold text-[#0A041A] dark:text-[#F4F7FF] block">اختر نمط المظهر المفضل:</label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  
                  {/* Light Mode Card */}
                  <button
                    type="button"
                    onClick={() => setTheme('light')}
                    className={`p-4 rounded-xl border text-right transition-all cursor-pointer flex flex-col justify-between gap-3 ${
                      theme === 'light'
                        ? 'border-[#5496FA] bg-[#EEF4FE] dark:bg-[#181429] ring-2 ring-[#5496FA]/25'
                        : 'border-[#E1EAF8] dark:border-[#25203B] bg-white dark:bg-[#110E1E] hover:bg-[#F5F8FF] dark:hover:bg-[#181429]'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="w-9 h-9 rounded-lg bg-[#FAB55A]/20 text-[#B0650B] dark:text-[#FAB55A] flex items-center justify-center">
                        <Sun className="w-5 h-5" />
                      </div>
                      {theme === 'light' && (
                        <span className="w-5 h-5 rounded-full bg-[#5496FA] text-white flex items-center justify-center">
                          <Check className="w-3 h-3 stroke-[3]" />
                        </span>
                      )}
                    </div>
                    <div>
                      <p className="font-bold text-sm text-[#0A041A] dark:text-[#F4F7FF]">الوضع الفاتح</p>
                      <p className="text-xs text-[#47516B] dark:text-[#A1ABCA] mt-0.5">مظهر ناصع بإضاءة سماوية هادئة</p>
                    </div>
                  </button>

                  {/* Dark Mode Card */}
                  <button
                    type="button"
                    onClick={() => setTheme('dark')}
                    className={`p-4 rounded-xl border text-right transition-all cursor-pointer flex flex-col justify-between gap-3 ${
                      theme === 'dark'
                        ? 'border-[#5496FA] bg-[#0A041A] ring-2 ring-[#5496FA]/40'
                        : 'border-[#E1EAF8] dark:border-[#25203B] bg-white dark:bg-[#110E1E] hover:bg-[#F5F8FF] dark:hover:bg-[#181429]'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="w-9 h-9 rounded-lg bg-[#0A041A] text-[#5496FA] flex items-center justify-center border border-[#2E284A]">
                        <Moon className="w-5 h-5" />
                      </div>
                      {theme === 'dark' && (
                        <span className="w-5 h-5 rounded-full bg-[#5496FA] text-white flex items-center justify-center">
                          <Check className="w-3 h-3 stroke-[3]" />
                        </span>
                      )}
                    </div>
                    <div>
                      <p className={`font-bold text-sm ${theme === 'dark' ? 'text-white' : 'text-[#0A041A] dark:text-[#F4F7FF]'}`}>الوضع الداكن</p>
                      <p className={`text-xs mt-0.5 ${theme === 'dark' ? 'text-[#A1ABCA]' : 'text-[#47516B] dark:text-[#A1ABCA]'}`}>مريح للعين بتباين ليلي عميق</p>
                    </div>
                  </button>

                  {/* System Default Card */}
                  <button
                    type="button"
                    onClick={() => setTheme('system')}
                    className={`p-4 rounded-xl border text-right transition-all cursor-pointer flex flex-col justify-between gap-3 ${
                      theme === 'system'
                        ? 'border-[#5496FA] bg-[#EEF4FE] dark:bg-[#181429] ring-2 ring-[#5496FA]/25'
                        : 'border-[#E1EAF8] dark:border-[#25203B] bg-white dark:bg-[#110E1E] hover:bg-[#F5F8FF] dark:hover:bg-[#181429]'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="w-9 h-9 rounded-lg bg-[#EEF4FE] dark:bg-[#181429] text-[#47516B] dark:text-[#A1ABCA] flex items-center justify-center">
                        <Monitor className="w-5 h-5" />
                      </div>
                      {theme === 'system' && (
                        <span className="w-5 h-5 rounded-full bg-[#5496FA] text-white flex items-center justify-center">
                          <Check className="w-3 h-3 stroke-[3]" />
                        </span>
                      )}
                    </div>
                    <div>
                      <p className="font-bold text-sm text-[#0A041A] dark:text-[#F4F7FF]">حسب النظام</p>
                      <p className="text-xs text-[#47516B] dark:text-[#A1ABCA] mt-0.5">يتزامن تلقائياً مع جهازك</p>
                    </div>
                  </button>
                </div>
              </div>

              {/* Note about Print Mode */}
              <div className="p-3.5 bg-[#EEF4FE] dark:bg-[#181429] border border-[#D4E1F5] dark:border-[#2E284A] rounded-xl text-xs text-[#0A041A] dark:text-[#F4F7FF] flex items-center gap-2">
                <Printer className="w-4 h-4 shrink-0 text-[#2E74E8] dark:text-[#5496FA]" />
                <span>
                  <strong>ملاحظة هامة:</strong> فواتير الطباعة وتقارير الحسابات تظل دائماً بأعلى درجات الوضوح واللون الأبيض القياسي للطباعة حتى عند تفعيل الوضع الداكن.
                </span>
              </div>
            </div>
          )}
          
          {activeTab === 'profile' && (
            <div className="max-w-xl">
               <h3 className="text-lg font-extrabold text-[#0A041A] dark:text-[#F4F7FF] mb-6 border-b border-[#E1EAF8] dark:border-[#25203B] pb-3">تفاصيل واسم النظام</h3>
               <form onSubmit={handleProfileSubmit} className="space-y-5">
                  <div className="space-y-1.5">
                    <label className="text-sm font-bold text-[#47516B] dark:text-[#A1ABCA]">اسم النظام</label>
                    <input 
                      type="text" required
                      value={profile.businessName}
                      onChange={e => setProfile({...profile, businessName: e.target.value})}
                      className="w-full border border-[#D4E1F5] dark:border-[#2E284A] bg-white dark:bg-[#181429] text-[#0A041A] dark:text-[#F4F7FF] rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-[#5496FA]/25 focus:border-[#5496FA] focus:outline-none" 
                    />
                  </div>
                  
                  <div className="space-y-1.5">
                    <label className="text-sm font-bold text-[#47516B] dark:text-[#A1ABCA]">رقم هاتف النظام للتواصل (اختياري)</label>
                    <input 
                      type="tel"
                      value={profile.phone}
                      onChange={e => setProfile({...profile, phone: e.target.value})}
                      placeholder="أدخل رقم الهاتف أو اتركه فارغاً..."
                      className="w-full border border-[#D4E1F5] dark:border-[#2E284A] bg-white dark:bg-[#181429] text-[#0A041A] dark:text-[#F4F7FF] rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-[#5496FA]/25 focus:border-[#5496FA] focus:outline-none tabular-nums" 
                      dir="ltr"
                    />
                  </div>
                  
                  <div className="space-y-1.5">
                    <label className="text-sm font-bold text-[#47516B] dark:text-[#A1ABCA]">العنوان</label>
                    <input 
                      type="text" required
                      value={profile.address}
                      onChange={e => setProfile({...profile, address: e.target.value})}
                      className="w-full border border-[#D4E1F5] dark:border-[#2E284A] bg-white dark:bg-[#181429] text-[#0A041A] dark:text-[#F4F7FF] rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-[#5496FA]/25 focus:border-[#5496FA] focus:outline-none" 
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-sm font-bold text-[#47516B] dark:text-[#A1ABCA]">السلوجان / وصف النظام (يظهر في صفحة تسجيل الدخول)</label>
                    <input 
                      type="text" required
                      value={profile.description}
                      onChange={e => setProfile({...profile, description: e.target.value})}
                      className="w-full border border-[#D4E1F5] dark:border-[#2E284A] bg-white dark:bg-[#181429] text-[#0A041A] dark:text-[#F4F7FF] rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-[#5496FA]/25 focus:border-[#5496FA] focus:outline-none" 
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-sm font-bold text-[#47516B] dark:text-[#A1ABCA]">الشعار (اللوجو)</label>
                    <div className="mt-2 flex items-center gap-4">
                      {profile.logo ? (
                        <div className="w-12 h-12 p-1 rounded-xl border border-[#D4E1F5] dark:border-[#2E284A] overflow-hidden flex items-center justify-center bg-white">
                          <img
                            src={profile.logo}
                            alt="Logo"
                            width="40"
                            height="40"
                            style={{ width: '40px', height: '40px', maxWidth: '40px', maxHeight: '40px', objectFit: 'contain' }}
                            className="w-10 h-10 object-contain"
                          />
                        </div>
                      ) : (
                        <div className="w-12 h-12 rounded-xl border border-[#D4E1F5] dark:border-[#2E284A] bg-[#F5F8FF] dark:bg-[#181429] flex flex-col justify-center items-center text-[#78839E]">
                           <Store className="w-5 h-5" />
                        </div>
                      )}
                      
                      <input 
                        type="file" 
                        ref={fileInputRef} 
                        onChange={handleLogoChange} 
                        accept="image/*" 
                        className="hidden" 
                      />
                      
                      <button 
                        type="button" 
                        onClick={() => fileInputRef.current?.click()}
                        className="px-4 py-2 flex items-center gap-2 bg-white dark:bg-[#181429] border border-[#D4E1F5] dark:border-[#2E284A] rounded-xl text-sm font-bold text-[#0A041A] dark:text-[#F4F7FF] hover:bg-[#EEF4FE] dark:hover:bg-[#201B36] cursor-pointer transition-colors"
                      >
                        <Upload className="w-4 h-4 text-[#2E74E8] dark:text-[#5496FA]" />
                        تغيير اللوجو
                      </button>
                      
                      {profile.logo && (
                        <button 
                          type="button" 
                          onClick={() => setProfile(prev => ({ ...prev, logo: null }))}
                          className="px-4 py-2 text-sm font-bold text-[#DC2626] dark:text-red-400 hover:bg-[#FEF2F2] dark:hover:bg-red-950/30 rounded-xl transition-colors border border-transparent hover:border-[#FECACA] cursor-pointer"
                        >
                          إزالة
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="pt-6">
                    <button type="submit" className="flex items-center gap-2 px-6 py-2.5 bg-[#5496FA] text-white rounded-xl font-bold hover:bg-[#3B82F6] transition-colors cursor-pointer shadow-sm shadow-[#5496FA]/25">
                      <Save className="w-4 h-4" />
                      حفظ التغييرات
                    </button>
                  </div>
               </form>
            </div>
          )}

        </div>
      </div>

    </div>
  );
}
