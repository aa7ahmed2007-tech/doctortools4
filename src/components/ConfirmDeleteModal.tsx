import React from 'react';
import { AlertTriangle, Trash2, X, Loader2 } from 'lucide-react';

export interface ConfirmDeleteModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title?: string;
  message?: string;
  itemName?: string;
  itemDetails?: string | React.ReactNode;
  warningNote?: string;
  confirmText?: string;
  cancelText?: string;
  isDeleting?: boolean;
}

export default function ConfirmDeleteModal({
  isOpen,
  onClose,
  onConfirm,
  title = 'تأكيد الحذف النهائي',
  message = 'هل أنت متأكد من رغبتك في حذف هذا العنصر بشكل نهائي؟',
  itemName,
  itemDetails,
  warningNote = 'تنبيه: لا يمكن التراجع عن هذه العملية أو استعادة البيانات بعد تأكيد الحذف.',
  confirmText = 'نعم، حذف نهائي',
  cancelText = 'إلغاء التراجع',
  isDeleting = false
}: ConfirmDeleteModalProps) {
  if (!isOpen) return null;

  return (
    <div 
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0A041A]/65 backdrop-blur-sm p-4 animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isDeleting) onClose();
      }}
    >
      <div 
        className="bg-white dark:bg-[#110E1E] rounded-2xl shadow-2xl w-full max-w-md overflow-hidden border border-red-200 dark:border-red-500/30 flex flex-col"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        {/* Modal Header with Warning Icon */}
        <div className="bg-[#FEF2F2] dark:bg-red-500/10 px-6 py-5 border-b border-red-100 dark:border-red-500/20 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-red-100 dark:bg-red-500/15 border border-red-200 dark:border-red-500/30 flex items-center justify-center text-[#DC2626] dark:text-red-400 shrink-0">
              <AlertTriangle className="w-5 h-5 text-[#DC2626] dark:text-red-400" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[#0A041A] dark:text-[#F4F7FF]">{title}</h3>
              <p className="text-xs text-[#DC2626] dark:text-red-400 font-medium">إجراء حساس يتطلب التأكيد</p>
            </div>
          </div>
          <button 
            type="button"
            onClick={onClose}
            disabled={isDeleting}
            className="text-[#47516B] hover:text-[#0A041A] dark:text-[#A1ABCA] dark:hover:text-white p-1.5 rounded-lg hover:bg-white/80 dark:hover:bg-[#181429] transition-colors disabled:opacity-50 cursor-pointer border-none bg-transparent"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 space-y-4">
          <p className="text-sm font-medium text-[#47516B] dark:text-[#D4E1F5] leading-relaxed">
            {message}
          </p>

          {/* Highlighted Item Badge if provided */}
          {itemName && (
            <div className="bg-[#F5F8FF] dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#25203B] rounded-xl p-3 flex flex-col gap-1 text-right">
              <span className="text-[11px] font-bold text-[#78839E] dark:text-[#A1ABCA]">العنصر المحدد للحذف:</span>
              <span className="text-sm font-bold text-[#0A041A] dark:text-[#F4F7FF] break-words">{itemName}</span>
              {itemDetails && (
                <div className="text-xs text-[#47516B] dark:text-[#A1ABCA] mt-0.5">
                  {itemDetails}
                </div>
              )}
            </div>
          )}

          {/* Warning Note */}
          {warningNote && (
            <div className="bg-[#FEF2F2] dark:bg-red-500/10 border border-red-200/80 dark:border-red-500/25 rounded-xl p-3 flex items-start gap-2.5 text-right">
              <p className="text-xs font-semibold text-red-800 dark:text-red-300 leading-normal">
                {warningNote}
              </p>
            </div>
          )}
        </div>

        {/* Action Buttons */}
        <div className="bg-[#F5F8FF] dark:bg-[#181429] px-6 py-4 border-t border-[#E1EAF8] dark:border-[#25203B] flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={isDeleting}
            className="px-4 py-2.5 rounded-xl border border-[#D4E1F5] dark:border-[#2E284A] text-[#0A041A] dark:text-[#F4F7FF] font-bold text-sm hover:bg-[#EEF4FE] dark:hover:bg-[#201B36] transition-colors cursor-pointer bg-white dark:bg-[#110E1E] disabled:opacity-50"
          >
            {cancelText}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isDeleting}
            className="px-5 py-2.5 rounded-xl bg-[#DC2626] hover:bg-red-700 text-white font-bold text-sm transition-colors shadow-sm hover:shadow flex items-center gap-2 cursor-pointer border-none disabled:opacity-75 disabled:cursor-wait"
          >
            {isDeleting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>جاري الحذف...</span>
              </>
            ) : (
              <>
                <Trash2 className="w-4 h-4" />
                <span>{confirmText}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
