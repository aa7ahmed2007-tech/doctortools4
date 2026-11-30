import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useAppData } from '../context/AppDataContext';
import { useNavigate } from 'react-router-dom';

export default function Login() {
  const [error, setError] = useState('');
  const { loginWithGoogle } = useAuth();
  const { businessProfile } = useAppData();
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const navigate = useNavigate();

  const handleGoogleLogin = async () => {
    setError('');
    setIsGoogleLoading(true);
    const result = await loginWithGoogle();
    setIsGoogleLoading(false);

    if (!result.success && result.error) {
      setError(result.error);
    } else if (result.success) {
      navigate('/', { replace: true });
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#DCEAFF] via-[#EEF4FE] to-[#F5F8FF] dark:from-[#090712] dark:via-[#0A041A] dark:to-[#110E1E] flex flex-col items-center justify-center gap-4 px-4 py-6 font-sans" dir="rtl">
      <div className="bg-white dark:bg-[#110E1E] rounded-3xl shadow-[0_24px_60px_-15px_rgba(10,4,26,0.16)] border border-[#E1EAF8] dark:border-[#25203B] w-full max-w-md p-6 sm:p-8 relative overflow-hidden">
        <div className="absolute top-0 left-0 w-full h-1.5 flex">
          <div className="flex-1 bg-[#FAB55A]" />
          <div className="flex-1 bg-[#5496FA]" />
          <div className="flex-1 bg-[#0A041A] dark:bg-[#25203B]" />
        </div>

        <div className="flex flex-col items-center justify-center text-center mt-2 mb-6">
          <div className="w-18 h-18 bg-white border border-[#E1EAF8] dark:border-[#25203B] rounded-2xl flex items-center justify-center mb-3.5 shadow-md overflow-hidden">
            <img src={businessProfile?.logo || '/logo.png'} alt="Doctor Tools" className="w-full h-full object-contain rounded-2xl" />
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#0A041A] dark:text-[#F4F7FF] tracking-tight">{businessProfile?.name || 'Doctor Tools'}</h1>
          <p className="text-[#47516B] dark:text-[#A1ABCA] font-medium mt-1.5 text-xs sm:text-sm">{businessProfile?.description || 'نظام متكامل لإدارة قطع غيار السيارات والعدد والأدوات'}</p>
        </div>

        <div className="bg-[#F5F8FF] dark:bg-[#181429] rounded-2xl p-5 border border-[#E1EAF8] dark:border-[#25203B] space-y-4">
          <div className="text-center space-y-1">
            <h2 className="text-[#0A041A] dark:text-[#F4F7FF] font-extrabold text-base">تسجيل الدخول إلى النظام</h2>
            <p className="text-xs text-[#47516B] dark:text-[#A1ABCA] leading-relaxed">
              تُحفظ جميع البيانات وتتزامن تلقائياً بشكل فوري وآمن على جميع أجهزتك بمجرد تسجيل الدخول.
            </p>
          </div>

          <button
            type="button"
            onClick={handleGoogleLogin}
            disabled={isGoogleLoading}
            className="w-full bg-[#0A041A] hover:bg-[#1B1533] dark:bg-[#5496FA] dark:hover:bg-[#3B82F6] text-white font-bold py-3.5 px-4 rounded-xl shadow-[0_10px_24px_-8px_rgba(10,4,26,0.35)] transition-all cursor-pointer flex items-center justify-center gap-3 disabled:opacity-70 disabled:cursor-not-allowed border-none text-sm"
          >
            {isGoogleLoading ? (
              <div className="w-5 h-5 border-2 border-white border-t-transparent flex-shrink-0 animate-spin rounded-full"></div>
            ) : (
              <>
                <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#4285F4" d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z" />
                  <path fill="#34A853" d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z" />
                  <path fill="#FBBC05" d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 0 0 0 10.76l3.98-3.09z" />
                  <path fill="#EA4335" d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z" />
                </svg>
                <span>الدخول بحساب Google</span>
              </>
            )}
          </button>
        </div>

        {error && (
          <div className="mt-4 p-3 bg-[#FEF2F2] dark:bg-red-500/12 border border-[#FCA5A5] dark:border-red-500/30 rounded-xl text-center">
            <p className="text-[#DC2626] dark:text-red-400 text-xs sm:text-sm font-bold">{error}</p>
          </div>
        )}
      </div>

      <footer className="text-center text-[#47516B] dark:text-[#7781A3] text-xs font-semibold">
        © 2026 {businessProfile?.name || 'Doctor Tools'} - جميع الحقوق محفوظة
      </footer>
    </div>
  );
}
