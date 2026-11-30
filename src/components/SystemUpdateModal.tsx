import React, { useState, useEffect } from 'react';
import { Sparkles, CheckCircle2, Zap, Printer, ShieldCheck, X } from 'lucide-react';

export default function SystemUpdateModal() {
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    // Check if user has already seen and dismissed this update modal permanently
    const hasSeenNotice = localStorage.getItem('system_update_notice_dismissed_v4');
    if (!hasSeenNotice) {
      setIsOpen(true);
    }
  }, []);

  const handleClose = () => {
    localStorage.setItem('system_update_notice_dismissed_v4', 'true');
    setIsOpen(false);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-[#0A041A]/65 backdrop-blur-xs animate-fade-in print:hidden" dir="rtl">
      <div className="bg-white dark:bg-[#110E1E] rounded-2xl shadow-2xl border border-[#E1EAF8] dark:border-[#25203B] max-w-sm w-full overflow-hidden relative max-h-[85vh] flex flex-col my-auto">
        
        {/* Header */}
        <div className="bg-[#0A041A] text-white p-4 relative shrink-0 border-b border-[#1E1A30]">
          <button 
            onClick={handleClose}
            className="absolute top-3 left-3 p-1 text-[#A1ABCA] hover:text-white bg-white/10 hover:bg-white/15 rounded-full transition-colors cursor-pointer"
            title="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#FAB55A] mb-1">
            <Sparkles className="w-3.5 h-3.5" />
            <span>تحديث النظام</span>
          </div>

          <h2 className="text-lg font-extrabold text-white flex items-center gap-1.5">
            تم التحديث بنجاح!
          </h2>
          <p className="text-[#A1ABCA] text-xs mt-0.5">
            اكتملت أعمال الصيانة وترقية المحرك لضمان السرعة والدقة.
          </p>
        </div>

        {/* Scrollable Content */}
        <div className="p-4 space-y-3 bg-[#F5F8FF] dark:bg-[#090712] overflow-y-auto">
          <div className="bg-[#EEF4FE] dark:bg-[#181429] border border-[#D4E1F5] dark:border-[#25203B] rounded-xl p-2.5 flex items-center gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-[#2E74E8] dark:text-[#5496FA] shrink-0" />
            <p className="text-[#0A041A] dark:text-[#F4F7FF] text-xs font-bold">النظام جاهز للعمل بكفاءة عالية</p>
          </div>

          <div className="space-y-2 text-xs">
            <div className="p-2.5 bg-white dark:bg-[#110E1E] rounded-xl border border-[#E1EAF8] dark:border-[#25203B] flex items-center gap-2.5">
              <Zap className="w-4 h-4 text-[#2E74E8] dark:text-[#5496FA] shrink-0" />
              <div>
                <h4 className="font-bold text-[#0A041A] dark:text-[#F4F7FF]">تحسين السرعة والأداء</h4>
                <p className="text-[11px] text-[#47516B] dark:text-[#A1ABCA]">استجابة أسرع للجداول والعمليات.</p>
              </div>
            </div>

            <div className="p-2.5 bg-white dark:bg-[#110E1E] rounded-xl border border-[#E1EAF8] dark:border-[#25203B] flex items-center gap-2.5">
              <Printer className="w-4 h-4 text-[#B0650B] dark:text-[#FAB55A] shrink-0" />
              <div>
                <h4 className="font-bold text-[#0A041A] dark:text-[#F4F7FF]">تطوير الطباعة HD</h4>
                <p className="text-[11px] text-[#47516B] dark:text-[#A1ABCA]">طباعة الفواتير بدقة عالية دون مشاكل.</p>
              </div>
            </div>

            <div className="p-2.5 bg-white dark:bg-[#110E1E] rounded-xl border border-[#E1EAF8] dark:border-[#25203B] flex items-center gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[#2E74E8] dark:text-[#5496FA] shrink-0" />
              <div>
                <h4 className="font-bold text-[#0A041A] dark:text-[#F4F7FF]">صيانة وأمان السجلات</h4>
                <p className="text-[11px] text-[#47516B] dark:text-[#A1ABCA]">حفظ تلقائي واستقرار تام للبيانات.</p>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-3 bg-white dark:bg-[#110E1E] border-t border-[#E1EAF8] dark:border-[#25203B] flex items-center justify-end shrink-0">
          <button
            onClick={handleClose}
            className="w-full py-2.5 bg-[#5496FA] hover:bg-[#3B82F6] text-white font-bold text-xs rounded-xl transition-colors cursor-pointer text-center border-none"
          >
            متابعة العمل
          </button>
        </div>

      </div>
    </div>
  );
}

