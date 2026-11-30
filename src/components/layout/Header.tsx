import React, { useState } from 'react';
import { Bell, Menu, Cloud, CloudOff, RefreshCw, Moon, Sun, AlertTriangle } from 'lucide-react';
import { useAppData } from '@/src/context/AppDataContext';
import { useAuth } from '@/src/context/AuthContext';
import { useTheme } from '@/src/context/ThemeContext';

export default function Header({ onMenuClick, isMobileMenuOpen }: { onMenuClick?: () => void, isMobileMenuOpen?: boolean }) {
  const { notifications, markAllNotificationsRead, syncStatus, syncNow, lastSyncTime, isLiveSyncActive } = useAppData();
  const { loginWithGoogle } = useAuth();
  const { isDarkMode, toggleDarkMode } = useTheme();
  const [showNotifications, setShowNotifications] = useState(false);
  const [isSyncingManual, setIsSyncingManual] = useState(false);
  const unreadCount = notifications.filter(n => !n.read).length;

  const isBusy = isSyncingManual || syncStatus === 'syncing';
  const hasSyncError = isLiveSyncActive && syncStatus === 'error';

  const handleManualSync = async () => {
    if (isBusy) return;
    setIsSyncingManual(true);
    try {
      if (!isLiveSyncActive) {
        await loginWithGoogle();
      } else {
        await syncNow();
      }
    } finally {
      setTimeout(() => setIsSyncingManual(false), 600);
    }
  };

  const desktopButtonClasses = !isLiveSyncActive
    ? 'bg-[#FAB55A]/15 hover:bg-[#FAB55A]/25 border-[#FAB55A]/50 text-[#0A041A] dark:text-[#FAB55A]'
    : hasSyncError
    ? 'bg-[#FEF2F2] dark:bg-red-950/30 hover:bg-[#FEE2E2] border-[#FECACA] dark:border-red-900/50 text-[#DC2626] dark:text-red-300'
    : 'bg-[#EEF4FE] dark:bg-[#181429] hover:bg-[#E1ECFD] dark:hover:bg-[#201B36] border-[#D4E1F5] dark:border-[#2E284A] text-[#0A041A] dark:text-[#F4F7FF]';

  const desktopLabel = !isLiveSyncActive
    ? 'ربط السحابة لحفظ البيانات (Google)'
    : hasSyncError
    ? 'تعذرت المزامنة — أعد المحاولة'
    : isBusy
    ? 'جاري مزامنة البيانات...'
    : 'قاعدة البيانات السحابية متصلة';

  const mobileLabel = !isLiveSyncActive
    ? 'ربط Google'
    : hasSyncError
    ? 'إعادة مزامنة'
    : isBusy
    ? 'مزامنة...'
    : 'متصل';

  return (
    <header className="h-16 bg-white/95 dark:bg-[#0D0A1A]/95 backdrop-blur-md border-b border-[#E1EAF8] dark:border-[#25203B] px-4 md:px-8 flex items-center justify-between flex-shrink-0 z-10 sticky top-0 print:hidden transition-colors">
      <div className="flex items-center gap-4 flex-1">
        
        {onMenuClick && (
          <button 
            onClick={onMenuClick}
            className="md:hidden p-2 -mr-2 text-[#47516B] dark:text-[#A1ABCA] hover:bg-[#EEF4FE] dark:hover:bg-[#181429] rounded-xl cursor-pointer transition-colors bg-transparent border-none block"
            aria-label="القائمة الجانبية"
          >
            <Menu className="w-5 h-5" />
          </button>
        )}

        {/* Real-Time Multi-Device Sync Control */}
        <button 
          onClick={handleManualSync}
          title={isLiveSyncActive ? "اضغط للتحديث والمزامنة الفورية مع قاعدة البيانات السحابية" : "اضغط لتسجيل الدخول بحساب Google وحفظ بياناتك على السحابة"}
          className={`hidden md:flex items-center gap-2 border px-3.5 py-1.5 rounded-xl text-xs transition-colors cursor-pointer ${desktopButtonClasses}`}
        >
          {!isLiveSyncActive ? (
            <CloudOff className="w-3.5 h-3.5 text-[#B0650B] dark:text-[#FAB55A]" />
          ) : hasSyncError ? (
            <AlertTriangle className="w-3.5 h-3.5 text-[#DC2626] dark:text-red-400" />
          ) : (
            <Cloud className="w-3.5 h-3.5 text-[#2E74E8] dark:text-[#5496FA]" />
          )}
          <span className="font-bold">{desktopLabel}</span>
          <RefreshCw className={`w-3 h-3 ${hasSyncError ? 'text-[#DC2626] dark:text-red-400' : 'text-[#2E74E8] dark:text-[#5496FA]'} ${isBusy ? 'animate-spin' : ''}`} />
          {isLiveSyncActive && !hasSyncError && lastSyncTime && (
            <span className="text-[11px] text-[#47516B] dark:text-[#A1ABCA] tabular-nums" dir="ltr">
              {lastSyncTime.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}
            </span>
          )}
        </button>
      </div>
      <div className="flex items-center gap-2 sm:gap-3 md:gap-4">
        {/* Mobile sync trigger */}
        <button 
          onClick={handleManualSync}
          className={`flex md:hidden items-center gap-1.5 border px-2.5 py-1.5 rounded-xl text-[11px] font-bold cursor-pointer transition-colors ${desktopButtonClasses}`}
        >
          {!isLiveSyncActive ? (
            <CloudOff className="w-3 h-3 text-[#B0650B] dark:text-[#FAB55A]" />
          ) : hasSyncError ? (
            <AlertTriangle className="w-3 h-3 text-[#DC2626] dark:text-red-400" />
          ) : (
            <Cloud className="w-3 h-3 text-[#2E74E8] dark:text-[#5496FA]" />
          )}
          <span>{mobileLabel}</span>
          <RefreshCw className={`w-2.5 h-2.5 ${hasSyncError ? 'text-[#DC2626] dark:text-red-400' : 'text-[#2E74E8] dark:text-[#5496FA]'} ${isBusy ? 'animate-spin' : ''}`} />
        </button>
        
        {/* Quick Dark Mode Toggle Button */}
        <button
          onClick={toggleDarkMode}
          title={isDarkMode ? 'التبديل إلى الوضع الفاتح' : 'التبديل إلى الوضع الداكن (Dark Mode)'}
          className="p-2 text-[#47516B] dark:text-[#A1ABCA] hover:text-[#2E74E8] dark:hover:text-[#5496FA] hover:bg-[#EEF4FE] dark:hover:bg-[#181429] rounded-xl cursor-pointer transition-colors border border-transparent hover:border-[#D4E1F5] dark:hover:border-[#2E284A] bg-transparent flex items-center justify-center"
          aria-label="تبديل الوضع الداكن"
        >
          {isDarkMode ? (
            <Sun className="w-5 h-5 text-[#FAB55A]" />
          ) : (
            <Moon className="w-5 h-5 text-[#0A041A]" />
          )}
        </button>

        <div className="relative">
          <button 
            onClick={() => setShowNotifications(!showNotifications)}
            className="relative p-2 text-[#47516B] dark:text-[#A1ABCA] hover:text-[#2E74E8] dark:hover:text-[#5496FA] hover:bg-[#EEF4FE] dark:hover:bg-[#181429] rounded-xl cursor-pointer transition-colors border border-transparent hover:border-[#D4E1F5] dark:hover:border-[#2E284A] bg-transparent"
            aria-label="الإشعارات"
          >
            <Bell className="h-5 w-5" aria-hidden="true" />
            {unreadCount > 0 && (
              <span className="absolute top-1.5 right-1.5 w-2 h-2 bg-[#FAB55A] rounded-full ring-2 ring-white dark:ring-[#0D0A1A]"></span>
            )}
          </button>

          {showNotifications && (
            <div className="absolute left-0 mt-3 w-80 bg-white dark:bg-[#110E1E] rounded-2xl shadow-xl border border-[#E1EAF8] dark:border-[#25203B] overflow-hidden z-20">
              <div className="flex items-center justify-between px-4 py-3 border-b border-[#E1EAF8] dark:border-[#25203B] bg-[#EEF4FE] dark:bg-[#181429]">
                <h3 className="font-bold text-sm text-[#0A041A] dark:text-[#F4F7FF]">الإشعارات</h3>
                {unreadCount > 0 && (
                  <button 
                    onClick={() => {
                      markAllNotificationsRead();
                      setShowNotifications(false);
                    }} 
                    className="text-[11px] text-[#2E74E8] dark:text-[#5496FA] hover:underline font-bold bg-transparent border-none cursor-pointer"
                  >
                    تحديد الكل كمقروء
                  </button>
                )}
              </div>
              <div className="max-h-64 overflow-y-auto">
                {notifications.length > 0 ? (
                  notifications.map(n => (
                    <div key={n.id} className={`px-4 py-3 border-b border-[#E1EAF8] dark:border-[#25203B] last:border-0 ${!n.read ? 'bg-[#EEF4FE]/65 dark:bg-[#181429]' : 'bg-white dark:bg-[#110E1E]'}`}>
                      <p className="text-sm font-bold text-[#0A041A] dark:text-[#F4F7FF]">{n.message}</p>
                      <span className="text-[10px] text-[#78839E] dark:text-[#7781A3] mt-1 block tabular-nums" dir="ltr">{new Date(n.date).toLocaleString('ar-EG')}</span>
                    </div>
                  ))
                ) : (
                  <div className="px-4 py-6 text-center text-[#78839E] dark:text-[#7781A3] text-sm">
                    لا توجد إشعارات حالياً
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
