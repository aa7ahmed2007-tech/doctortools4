import React from 'react';
import { CalendarClock, RotateCcw } from 'lucide-react';
import { toDateTimeLocalValue } from '../utils/dateTime';

type DateTimeFieldProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  hint?: string;
  className?: string;
};

export default function DateTimeField({
  label,
  value,
  onChange,
  required = false,
  hint,
  className = '',
}: DateTimeFieldProps) {
  return (
    <div className={`space-y-1.5 ${className}`}>
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs sm:text-sm font-bold text-[#47516B] dark:text-[#A1ABCA] flex items-center gap-1.5">
          <CalendarClock className="w-3.5 h-3.5 text-[#2E74E8] dark:text-[#5496FA] shrink-0" />
          <span>{label}</span>
        </label>
        <button
          type="button"
          onClick={() => onChange(toDateTimeLocalValue(new Date()))}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-bold text-[#2E74E8] dark:text-[#5496FA] bg-[#EEF4FE] dark:bg-[#181429] hover:bg-[#D4E1F5] dark:hover:bg-[#25203B] border border-[#D4E1F5] dark:border-[#2E284A] transition-colors cursor-pointer"
          title="تعيين التاريخ والوقت الحالي"
        >
          <RotateCcw className="w-3 h-3" />
          <span>الآن</span>
        </button>
      </div>
      <input
        type="datetime-local"
        required={required}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        dir="ltr"
        className="w-full border border-[#D4E1F5] dark:border-[#2E284A] bg-white dark:bg-[#181429] text-[#0A041A] dark:text-[#F4F7FF] rounded-xl px-3.5 py-2.5 text-sm font-bold focus:ring-2 focus:ring-[#5496FA]/25 focus:border-[#5496FA] focus:outline-none tabular-nums dark:[color-scheme:dark]"
      />
      {hint && (
        <p className="text-[10px] text-[#78839E] dark:text-[#A1ABCA]">{hint}</p>
      )}
    </div>
  );
}
