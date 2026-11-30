import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useAppData } from '../context/AppDataContext';
import { useNavigate } from 'react-router-dom';

export default function Login() {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const { login } = useAuth();
  const { businessProfile } = useAppData();
  const [isLoading, setIsLoading] = useState(false);
  const navigate = useNavigate();

  const handleSubmit = async (e?: React.FormEvent | React.KeyboardEvent | React.MouseEvent) => {
    if (e && e.preventDefault) {
      e.preventDefault();
    }
    setError('');
    
    if (!password) {
      setError('يرجى إدخال كلمة المرور.');
      return;
    }

    setIsLoading(true);
    const result = await login(password);
    setIsLoading(false);

    if (!result.success && result.error) {
      setError(result.error);
    } else {
      navigate('/', { replace: true });
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#DCEAFF] via-[#EEF4FE] to-[#F5F8FF] dark:from-[#090712] dark:via-[#0A041A] dark:to-[#110E1E] flex items-center justify-center p-4 font-sans" dir="rtl">
      <div className="bg-white dark:bg-[#110E1E] rounded-3xl shadow-[0_24px_60px_-15px_rgba(10,4,26,0.16)] border border-[#E1EAF8] dark:border-[#25203B] w-full max-w-md p-8 relative overflow-hidden">
        <div className="absolute top-0 left-0 w-full h-1.5 flex">
          <div className="flex-1 bg-[#FAB55A]" />
          <div className="flex-1 bg-[#5496FA]" />
          <div className="flex-1 bg-[#0A041A] dark:bg-[#25203B]" />
        </div>
        
        <div className="flex flex-col items-center justify-center text-center mt-4 mb-8">
          <div className="w-20 h-20 bg-white border border-[#E1EAF8] dark:border-[#25203B] rounded-2xl flex items-center justify-center mb-5 shadow-md overflow-hidden">
            <img src={businessProfile?.logo || '/logo.png'} alt="Doctor Tools" className="w-full h-full object-contain rounded-2xl" />
          </div>
          <h1 className="text-3xl font-extrabold text-[#0A041A] dark:text-[#F4F7FF] tracking-tight">{businessProfile?.name || 'Doctor Tools'}</h1>
          <p className="text-[#47516B] dark:text-[#A1ABCA] font-medium mt-2 text-sm">{businessProfile?.description || 'نظام متكامل لإدارة قطع غيار السيارات والعدد والأدوات'}</p>
        </div>

        <div className="bg-[#F5F8FF] dark:bg-[#181429] rounded-2xl p-6 border border-[#E1EAF8] dark:border-[#25203B] mb-4">
          <p className="text-[#0A041A] dark:text-[#F4F7FF] font-bold text-center mb-4">تسجيل الدخول للموظفين والإدارة</p>
          
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-[#47516B] dark:text-[#A1ABCA] mb-1.5">كلمة المرور</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    handleSubmit(e as any);
                  }
                }}
                className="w-full border border-[#D4E1F5] dark:border-[#2E284A] rounded-xl px-4 py-3 bg-white dark:bg-[#110E1E] text-[#0A041A] dark:text-[#F4F7FF] focus:ring-2 focus:ring-[#5496FA] focus:border-[#5496FA] focus:outline-none transition-all"
                placeholder="أدخل كلمة المرور (admin)..."
              />
            </div>
            
            <button
              onClick={handleSubmit}
              disabled={isLoading}
              className="w-full bg-[#5496FA] hover:bg-[#3B82F6] text-white font-bold py-3.5 px-4 rounded-xl shadow-[0_10px_24px_-8px_rgba(84,150,250,0.65)] transition-all cursor-pointer flex items-center justify-center gap-3 disabled:opacity-70 disabled:cursor-not-allowed border-none"
            >
              {isLoading ? (
                 <div className="w-5 h-5 border-2 border-white border-t-transparent flex-shrink-0 animate-spin rounded-full"></div>
              ) : (
                 <span>دخول النظام</span>
              )}
            </button>
          </div>
        </div>

        {error && (
          <div className="mt-4 p-3 bg-[#FEF2F2] dark:bg-red-500/12 border border-[#FCA5A5] dark:border-red-500/30 rounded-xl text-center">
            <p className="text-[#DC2626] dark:text-red-400 text-sm font-bold">{error}</p>
          </div>
        )}
      </div>
      
      <div className="fixed bottom-4 text-center w-full text-[#47516B] dark:text-[#7781A3] text-xs font-semibold">
        © 2026 {businessProfile?.name || 'Doctor Tools'} - جميع الحقوق محفوظة
      </div>
    </div>
  );
}
