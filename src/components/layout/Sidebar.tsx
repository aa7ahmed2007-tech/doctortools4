import React from 'react';
import { NavLink } from 'react-router-dom';
import { 
  Package, 
  FileText, 
  Users, 
  Factory, 
  LayoutDashboard,
  History,
  Settings,
  LogOut,
  Download,
  Database
} from 'lucide-react';
import { cn } from '@/src/utils/cn';
import { useAuth } from '@/src/context/AuthContext';
import { useAppData } from '@/src/context/AppDataContext';
import { useInstallPrompt } from '@/src/hooks/useInstallPrompt';

const navigation = [
  { name: 'لوحة التحكم', to: '/', icon: LayoutDashboard },
  { name: 'الفواتير والمبيعات', to: '/invoices', icon: FileText },
  { name: 'إدارة المخزون', to: '/inventory', icon: Package },
  { name: 'العملاء', to: '/customers', icon: Users },
  { name: 'الموردون', to: '/suppliers', icon: Factory },
  { name: 'سجل المعاملات', to: '/audit-log', icon: History },
  { name: 'النسخ الاحتياطي', to: '/backup', icon: Database },
  { name: 'الإعدادات', to: '/settings', icon: Settings },
];

export default function Sidebar({ onCloseMobile }: { onCloseMobile?: () => void }) {
  const { logout, firebaseUser } = useAuth();
  const { businessProfile } = useAppData();
  const { isInstallable, installApp } = useInstallPrompt();
  const userInitial = (firebaseUser?.displayName || firebaseUser?.email || 'م').trim().charAt(0).toUpperCase();
  
  return (
    <aside className="w-64 bg-[#0A041A] text-[#F4F7FF] flex flex-col border-l border-[#1E1A30] flex-shrink-0 h-screen print:hidden shadow-2xl md:shadow-none relative">
      <div className="p-5 sm:p-6 flex items-center justify-between gap-3 border-b border-[#1E1A30]">
        <div className="flex items-center gap-2.5 overflow-hidden">
          <div className="w-9 h-9 p-0.5 rounded-xl overflow-hidden flex items-center justify-center flex-shrink-0 shadow-sm border border-[#2B2544] bg-white">
            <img 
              src={businessProfile.logo || '/logo.png'} 
              alt={businessProfile.name || 'Doctor Tools'} 
              width="32"
              height="32"
              style={{ width: '32px', height: '32px', maxWidth: '32px', maxHeight: '32px', objectFit: 'contain' }}
              className="w-8 h-8 object-contain" 
            />
          </div>
          <span className="text-lg font-extrabold tracking-tight truncate text-white">{businessProfile.name || 'Doctor Tools'}</span>
        </div>
        
        {onCloseMobile && (
          <button 
            onClick={onCloseMobile}
            className="md:hidden p-1.5 text-[#A1ABCA] hover:text-white rounded-lg hover:bg-[#181429] cursor-pointer transition-colors"
          >
            <span className="sr-only">Close sidebar</span>
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        )}
      </div>
      <nav className="flex-1 py-4 px-3 space-y-1 overflow-y-auto">
        {navigation.map((item) => (
          <NavLink
            key={item.name}
            to={item.to}
            onClick={() => {
              if (onCloseMobile) onCloseMobile();
            }}
            className={({ isActive }) =>
              cn(
                'flex items-center gap-3 px-3.5 py-2.5 rounded-xl transition-all duration-150 whitespace-nowrap',
                isActive
                  ? 'bg-[#5496FA] text-white shadow-[0_6px_18px_-6px_rgba(84,150,250,0.55)] font-bold'
                  : 'text-[#A1ABCA] hover:bg-[#161226] hover:text-white font-medium'
              )
            }
          >
            {({ isActive }) => (
              <>
                <div className="w-5 h-5 flex items-center justify-center shrink-0" dir="ltr">
                  <item.icon
                    className={cn("w-[18px] h-[18px]", isActive ? "text-white" : "text-[#7E89AC]")}
                    aria-hidden="true"
                  />
                </div>
                <span className="text-sm">{item.name}</span>
              </>
            )}
          </NavLink>
        ))}
        {isInstallable && (
          <button
            onClick={installApp}
            className="w-full mt-4 flex items-center justify-center gap-2 px-3 py-3 bg-[#FAB55A] hover:bg-[#F2A541] text-[#0A041A] rounded-xl transition-colors font-extrabold shadow-md cursor-pointer border-none"
          >
            <Download className="w-5 h-5" />
            تثبيت التطبيق 
          </button>
        )}
      </nav>
      <div className="p-4 border-t border-[#1E1A30] bg-[#070512] flex flex-col gap-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-full bg-[#181429] border border-[#FAB55A]/35 flex items-center justify-center text-xs font-extrabold text-[#FAB55A] shrink-0 overflow-hidden">
              {firebaseUser?.photoURL ? (
                <img src={firebaseUser.photoURL} alt={firebaseUser.displayName || 'مستخدم'} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
              ) : (
                userInitial
              )}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-white truncate">{firebaseUser?.displayName || 'مدير النظام'}</p>
              <p className="text-[11px] text-[#A1ABCA] font-medium truncate" dir="ltr">
                {firebaseUser?.email || ''}
              </p>
            </div>
          </div>
          <button onClick={() => { void logout(); }} className="text-[#A1ABCA] hover:text-[#FAB55A] cursor-pointer p-2 flex-shrink-0 rounded-lg hover:bg-[#181429] transition-colors bg-transparent border-none" title="تسجيل خروج">
            <LogOut className="w-5 h-5" />
          </button>
        </div>

        {/* Developer Branding Widget */}
        <div className="px-3 py-2.5 bg-[#110E1E] border border-[#25203B] rounded-xl text-center">
          <p className="text-[10px] text-[#7781A3] font-mono tracking-wider font-semibold">
            ALL RIGHTS RESERVED © 2026
          </p>
          <p className="text-[11px] text-[#A1ABCA] font-mono mt-1">
            Developed by <a href="https://www.facebook.com/share/1HSRJmLCAn/" target="_blank" rel="noopener noreferrer" className="text-[#FAB55A] font-extrabold tracking-wide hover:text-[#5496FA] transition-colors underline decoration-dotted">Fox Tech</a>
          </p>
        </div>
      </div>
    </aside>
  );
}
