import React, { useMemo, useState } from 'react';
import { useAppData } from '@/src/context/AppDataContext';
import { History, ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import { formatArabicDateTime, parseFlexibleTimestamp } from '../utils/dateTime';

export default function AuditLog() {
  const { invoices, purchases, customers, suppliers } = useAppData();
  const [visibleCount, setVisibleCount] = useState(50);

  const transactions = useMemo(() => {
    const customerMap = new Map<string, string>(customers.map((c) => [c.id, c.name]));
    const supplierMap = new Map<string, string>(suppliers.map((s) => [s.id, s.name]));
    const list: Array<{
      id: string;
      type: 'sale' | 'purchase';
      title: string;
      entity: string;
      date: string;
      timestamp: number;
      total: number;
      paid: number;
    }> = [];

    // Invoices (Sales, Quotes, Customer Payments)
    for (const inv of invoices) {
      const custName = customerMap.get(inv.customerId);
      const isPayment = !inv.isQuote && inv.items.length === 0 && inv.total === 0;
      const title = isPayment
        ? `سداد دفعة من عميل (${inv.invoiceNumber})`
        : inv.isQuote
          ? `عرض سعر رقم ${inv.invoiceNumber}`
          : `فاتورة بيع صادرة رقم ${inv.invoiceNumber}`;
      list.push({
        id: `INV-${inv.id}`,
        type: 'sale',
        title,
        entity: inv.isQuote && inv.customCustomerName ? inv.customCustomerName : (custName || 'عميل نقدي'),
        date: inv.date,
        timestamp: parseFlexibleTimestamp(inv.date),
        total: inv.total,
        paid: inv.paid,
      });
    }

    // Purchases & Supplier Payments
    for (const pur of purchases) {
      const supName = supplierMap.get(pur.supplierId);
      const isPayment = pur.items.length === 0 && pur.total === 0;
      list.push({
        id: `PUR-${pur.id}`,
        type: 'purchase',
        title: isPayment ? 'سند صرف / سداد لمورد' : 'عملية توريد / شراء',
        entity: supName || 'مورد محذوف',
        date: pur.date,
        timestamp: parseFlexibleTimestamp(pur.date),
        total: pur.total,
        paid: pur.paid,
      });
    }

    // Sort descending using pre-parsed numeric timestamps
    return list.sort((a, b) => b.timestamp - a.timestamp);
  }, [invoices, purchases, customers, suppliers]);

  const visibleTransactions = useMemo(() => {
    return transactions.slice(0, visibleCount);
  }, [transactions, visibleCount]);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-extrabold text-[#0A041A] dark:text-[#F4F7FF]">سجل المعاملات</h2>
        <p className="mt-1 text-sm text-[#47516B] dark:text-[#A1ABCA]">سجل زمني لجميع عمليات البيع والشراء التي تمت على النظام</p>
      </div>

      <div className="bg-white dark:bg-[#110E1E] rounded-2xl border border-[#E1EAF8] dark:border-[#25203B] flex flex-col p-5 sm:p-6">
        <div className="space-y-3">
          {transactions.length === 0 ? (
            <div className="text-center text-[#78839E] dark:text-[#7781A3] py-12 flex flex-col items-center">
              <History className="w-12 h-12 mb-3 opacity-25 text-[#2E74E8] dark:text-[#5496FA]" />
              <p className="font-bold">لا توجد معاملات مسجلة حتى الآن</p>
            </div>
          ) : (
            visibleTransactions.map((tx) => (
              <div key={tx.id} className="flex flex-col sm:flex-row sm:items-center justify-between p-4 bg-[#F5F8FF] dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#25203B] rounded-xl hover:border-[#5496FA] transition-colors">
                <div className="flex items-start gap-4">
                  <div className={`mt-0.5 w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 min-w-[40px] ${tx.type === 'sale' ? 'bg-[#EEF4FE] text-[#2E74E8] dark:bg-[#5496FA]/15 dark:text-[#5496FA]' : 'bg-[#FFF6E6] text-[#B0650B] dark:bg-[#FAB55A]/15 dark:text-[#FAB55A]'}`} dir="ltr">
                     {tx.type === 'sale' ? <ArrowUpRight className="w-5 h-5" /> : <ArrowDownLeft className="w-5 h-5" />}
                  </div>
                  <div>
                    <h4 className="font-bold text-[#0A041A] dark:text-[#F4F7FF]">{tx.title}</h4>
                    <p className="text-sm font-semibold text-[#47516B] dark:text-[#A1ABCA] mt-0.5">{tx.entity}</p>
                    <p className="text-xs text-[#78839E] dark:text-[#7781A3] mt-1 tabular-nums">{formatArabicDateTime(tx.date)}</p>
                  </div>
                </div>
                
                <div className="mt-4 sm:mt-0 text-right tabular-nums">
                  <p className="text-sm text-[#47516B] dark:text-[#A1ABCA] font-bold">الإجمالي: <span className="text-[#0A041A] dark:text-[#F4F7FF]" dir="ltr">{tx.total.toLocaleString()}</span> ج.م</p>
                  <p className="text-sm text-[#47516B] dark:text-[#A1ABCA] font-bold mt-1">
                    المدفوع كاش: 
                    <span className={tx.paid >= tx.total ? 'text-[#0F9D6E] dark:text-emerald-400' : (tx.paid === 0 ? 'text-[#DC2626] dark:text-red-400' : 'text-[#B0650B] dark:text-[#FAB55A]')} dir="ltr"> {tx.paid.toLocaleString()}</span> ج.م
                  </p>
                </div>
              </div>
            ))
          )}
        </div>

        {transactions.length > visibleCount && (
          <div className="pt-4 mt-4 border-t border-[#E1EAF8] dark:border-[#25203B] flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => setVisibleCount((prev) => prev + 50)}
              className="px-5 py-2.5 bg-[#5496FA] hover:bg-[#3B82F6] text-white rounded-xl text-xs sm:text-sm font-bold cursor-pointer transition-colors shadow-xs whitespace-nowrap"
            >
              عرض المزيد ({Math.min(50, transactions.length - visibleCount)} معاملة إضافية)
            </button>
            <button
              type="button"
              onClick={() => setVisibleCount(transactions.length)}
              className="px-4 py-2.5 bg-[#F5F8FF] dark:bg-[#181429] border border-[#D4E1F5] dark:border-[#2E284A] text-[#0A041A] dark:text-[#F4F7FF] hover:bg-[#EEF4FE] dark:hover:bg-[#25203B] rounded-xl text-xs sm:text-sm font-bold cursor-pointer transition-colors whitespace-nowrap"
            >
              عرض الكل ({transactions.length})
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
