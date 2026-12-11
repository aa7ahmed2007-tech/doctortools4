import React, { useMemo } from 'react';
import { useAppData } from '@/src/context/AppDataContext';
import { Package, FileText, ArrowUpRight, TrendingDown, Wallet, CreditCard, AlertTriangle, ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatArabicDateTime, parseFlexibleDate } from '../utils/dateTime';

export default function Dashboard() {
  const { inventory, invoices, customers, businessProfile, lastAutoBackupAt, autoBackupEnabled } = useAppData();

  const customerMap = useMemo(() => {
    const map = new Map<string, string>();
    customers.forEach(c => map.set(c.id, c.name));
    return map;
  }, [customers]);

  const { todaySales, todayDebt, todayCash, allTimeDebt, lowStockCount, recentInvoices } = useMemo(() => {
    const now = new Date();
    const todayYear = now.getFullYear();
    const todayMonth = now.getMonth();
    const todayDate = now.getDate();
    
    let sales = 0;
    let debt = 0;
    let cash = 0;

    for (let i = 0; i < invoices.length; i++) {
      const inv = invoices[i];
      if (inv.isQuote) continue;
      const invDate = parseFlexibleDate(inv.date);
      if (
        invDate &&
        invDate.getFullYear() === todayYear &&
        invDate.getMonth() === todayMonth &&
        invDate.getDate() === todayDate
      ) {
        sales += inv.total || 0;
        if ((inv.total || 0) > 0) {
          debt += Math.max(0, (inv.total || 0) - (inv.paid || 0));
        }
        cash += inv.paid || 0;
      }
    }
    
    let totalCustomerDebt = 0;
    for (let i = 0; i < customers.length; i++) {
      totalCustomerDebt += customers[i].balance || 0;
    }

    let lowStock = 0;
    for (let i = 0; i < inventory.length; i++) {
      if ((inventory[i].quantity || 0) <= 5) lowStock++;
    }

    const recent = invoices.slice(0, 5);
    const roundMoney = (val: number) => {
      const r = Math.round(val * 100) / 100;
      return Object.is(r, -0) ? 0 : r;
    };

    return {
      todaySales: roundMoney(sales),
      todayDebt: roundMoney(debt),
      todayCash: roundMoney(cash),
      allTimeDebt: roundMoney(totalCustomerDebt),
      lowStockCount: lowStock,
      recentInvoices: recent
    };
  }, [invoices, customers, inventory]);

  return (
    <div className="space-y-6">
      
      {/* Top Executive Welcome Section */}
      <div className="flex flex-col md:flex-row justify-between items-center bg-[#0A041A] text-white p-6 sm:p-7 rounded-2xl shadow-[0_18px_38px_-18px_rgba(10,4,26,0.45)] border border-[#1E1A30] relative overflow-hidden">
        <div className="absolute top-0 inset-x-0 h-[3px] flex">
          <div className="flex-1 bg-[#FAB55A]" />
          <div className="flex-1 bg-[#5496FA]" />
          <div className="flex-1 bg-[#1E1A30]" />
        </div>
        <div className="text-right mb-5 md:mb-0 w-full md:w-auto relative z-10">
           <h2 className="text-2xl md:text-3xl font-extrabold text-white mb-1.5 flex items-center justify-start gap-2 tracking-tight">
              مرحباً بك في {businessProfile?.name || 'Doctor Tools'}
           </h2>
           <p className="text-[#A1ABCA] text-sm md:text-base">{businessProfile?.description || 'نظام متكامل لإدارة قطع غيار السيارات والعدد والأدوات'}</p>
           {lastAutoBackupAt && (
             <div className="mt-2.5 inline-flex items-center gap-1.5 bg-[#181429] border border-[#2B2544] px-3 py-1.5 rounded-lg text-xs font-bold text-[#FAB55A]">
               <span>{autoBackupEnabled ? 'آخر نسخة تلقائية (كل 12 ساعة):' : 'آخر نسخة احتياطية تلقائية:'}</span>
               <span dir="ltr" className="tabular-nums">
                 {new Date(lastAutoBackupAt).toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' })}
               </span>
             </div>
           )}
        </div>
        <div className="flex gap-3 w-full md:w-auto relative z-10 shrink-0">
           <Link to="/inventory" className="flex-1 md:flex-none justify-center bg-[#181429] border border-[#2B2544] text-white px-5 py-3 rounded-xl font-bold text-sm flex items-center gap-2 hover:bg-[#201B36] transition-colors whitespace-nowrap">
               <Package className="w-4 h-4 text-[#FAB55A]"/> المستودع
           </Link>
           <Link to="/invoices" className="flex-1 md:flex-none justify-center bg-[#5496FA] hover:bg-[#3B82F6] text-white px-5 py-3 rounded-xl font-bold text-sm flex items-center gap-2 shadow-[0_10px_24px_-8px_rgba(84,150,250,0.6)] transition-colors whitespace-nowrap">
               <FileText className="w-4 h-4"/> فاتورة بيع جديدة
           </Link>
        </div>
      </div>

      {/* Stats Cards Grid — Calm 60-30-10 Executive Hierarchy */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
        
        <div className="bg-white dark:bg-[#110E1E] p-5 sm:p-6 rounded-2xl border border-[#E1EAF8] dark:border-[#25203B] flex items-center justify-between min-h-[120px] transition-colors">
           <div>
             <h3 className="text-xs sm:text-sm font-bold text-[#47516B] dark:text-[#A1ABCA] mb-1.5">القطع بالمستودع</h3>
             <p className="text-2xl sm:text-3xl font-extrabold text-[#0A041A] dark:text-[#F4F7FF] tabular-nums">{inventory.length}</p>
           </div>
           <div className="w-12 h-12 bg-[#EEF4FE] dark:bg-[#5496FA]/14 text-[#2E74E8] dark:text-[#5496FA] rounded-xl flex items-center justify-center flex-shrink-0" dir="ltr">
             <Package className="w-6 h-6" />
           </div>
        </div>

        <div className="bg-white dark:bg-[#110E1E] p-5 sm:p-6 rounded-2xl border border-[#E1EAF8] dark:border-[#25203B] flex items-center justify-between min-h-[120px] transition-colors">
           <div>
             <h3 className="text-xs sm:text-sm font-bold text-[#47516B] dark:text-[#A1ABCA] mb-1.5 whitespace-nowrap">مبيعات اليوم <span className="text-[11px] font-medium text-[#78839E] dark:text-[#7781A3]">· الإجمالي</span></h3>
             <p className="text-2xl sm:text-3xl font-extrabold text-[#0A041A] dark:text-[#F4F7FF] tabular-nums">{todaySales.toLocaleString()} <span className="text-xs sm:text-sm font-bold text-[#78839E] dark:text-[#7781A3]">ج.م</span></p>
           </div>
           <div className="w-12 h-12 bg-[#ECFDF5] dark:bg-emerald-500/12 text-[#0F9D6E] dark:text-emerald-400 rounded-xl flex items-center justify-center flex-shrink-0" dir="ltr">
             <ArrowUpRight className="w-6 h-6" />
           </div>
        </div>

        <div className="bg-white dark:bg-[#110E1E] p-5 sm:p-6 rounded-2xl border border-[#E1EAF8] dark:border-[#25203B] flex items-center justify-between min-h-[120px] transition-colors">
           <div>
             <h3 className="text-xs sm:text-sm font-bold text-[#47516B] dark:text-[#A1ABCA] mb-1.5 whitespace-nowrap">الديون المعلقة <span className="text-[11px] font-medium text-[#78839E] dark:text-[#7781A3]">· اليوم</span></h3>
             <p className="text-2xl sm:text-3xl font-extrabold text-[#0A041A] dark:text-[#F4F7FF] tabular-nums">{todayDebt.toLocaleString()} <span className="text-xs sm:text-sm font-bold text-[#78839E] dark:text-[#7781A3]">ج.م</span></p>
           </div>
           <div className="w-12 h-12 bg-[#FFF6E6] dark:bg-[#FAB55A]/15 text-[#B0650B] dark:text-[#FAB55A] rounded-xl flex items-center justify-center flex-shrink-0" dir="ltr">
             <TrendingDown className="w-6 h-6" />
           </div>
        </div>

        <div className="bg-white dark:bg-[#110E1E] p-5 sm:p-6 rounded-2xl border border-[#5496FA]/45 dark:border-[#5496FA]/35 flex flex-col justify-between min-h-[120px] transition-colors">
           <div className="flex items-center justify-between w-full">
             <div>
               <h3 className="text-xs sm:text-sm font-bold text-[#2E74E8] dark:text-[#5496FA] mb-1.5">الموجود في الدرج</h3>
               <p className="text-2xl sm:text-3xl font-extrabold text-[#2E74E8] dark:text-[#5496FA] tabular-nums">{todayCash.toLocaleString()} <span className="text-xs sm:text-sm font-bold text-[#78839E] dark:text-[#7781A3]">ج.م</span></p>
             </div>
             <div className="w-12 h-12 bg-[#EEF4FE] dark:bg-[#5496FA]/14 text-[#2E74E8] dark:text-[#5496FA] rounded-xl flex items-center justify-center flex-shrink-0" dir="ltr">
               <Wallet className="w-6 h-6" />
             </div>
           </div>
           <p className="text-[11px] font-semibold text-[#47516B] dark:text-[#A1ABCA] border-t border-[#EEF4FE] dark:border-[#25203B] pt-2 mt-2 w-full text-center tabular-nums">المبيعات الكاش - المصروفات: 0 ج</p>
        </div>

        <div className="bg-white dark:bg-[#110E1E] p-5 sm:p-6 rounded-2xl border border-[#E1EAF8] dark:border-[#25203B] flex items-center justify-between min-h-[120px] transition-colors">
           <div>
             <h3 className="text-xs sm:text-sm font-bold text-[#47516B] dark:text-[#A1ABCA] mb-1.5">الديون بكل الأيام</h3>
             <p className={`text-2xl sm:text-3xl font-extrabold tabular-nums ${allTimeDebt > 0 ? 'text-[#DC2626] dark:text-red-400' : 'text-[#0A041A] dark:text-[#F4F7FF]'}`}>{allTimeDebt.toLocaleString()} <span className="text-xs sm:text-sm font-bold text-[#78839E] dark:text-[#7781A3]">ج.م</span></p>
           </div>
           <div className="w-12 h-12 bg-[#FEF2F2] dark:bg-red-500/12 text-[#DC2626] dark:text-red-400 rounded-xl flex items-center justify-center flex-shrink-0" dir="ltr">
             <CreditCard className="w-6 h-6" />
           </div>
        </div>

        <div className="bg-white dark:bg-[#110E1E] p-5 sm:p-6 rounded-2xl border border-[#E1EAF8] dark:border-[#25203B] flex items-center justify-between min-h-[120px] relative overflow-hidden transition-colors">
           <div>
             <h3 className="text-xs sm:text-sm font-bold text-[#47516B] dark:text-[#A1ABCA] mb-1.5">أوشكت على النفاذ</h3>
             <p className={`text-2xl sm:text-3xl font-extrabold tabular-nums ${lowStockCount > 0 ? "text-[#DC2626] dark:text-red-400" : "text-[#0A041A] dark:text-[#F4F7FF]"}`}>{lowStockCount}</p>
           </div>
           <div className={`w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0 z-10 ${lowStockCount > 0 ? "bg-[#FEF2F2] dark:bg-red-500/12 text-[#DC2626] dark:text-red-400" : "bg-[#FFF6E6] dark:bg-[#FAB55A]/15 text-[#B0650B] dark:text-[#FAB55A]"}`} dir="ltr">
             <AlertTriangle className="w-6 h-6" />
           </div>
        </div>

      </div>

      {/* Main Content Area */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
         
         <div className="col-span-1 lg:col-span-2 bg-white dark:bg-[#110E1E] rounded-2xl border border-[#E1EAF8] dark:border-[#25203B] overflow-hidden transition-colors">
            <div className="p-4 sm:p-6 flex justify-between items-center border-b border-[#EEF4FE] dark:border-[#25203B] gap-4">
               <h3 className="font-bold text-base sm:text-lg text-[#0A041A] dark:text-[#F4F7FF] flex items-center gap-2">
                 <FileText className="w-5 h-5 text-[#2E74E8] dark:text-[#5496FA]" />
                 آخر الفواتير الصادرة
               </h3>
               <Link to="/invoices" className="text-xs sm:text-sm font-bold text-[#2E74E8] dark:text-[#5496FA] flex items-center gap-1 hover:underline whitespace-nowrap">
                 عرض المبيعات <ArrowLeft className="w-4 h-4" />
               </Link>
            </div>

            {/* Mobile View: Recent Invoices Cards */}
            <div className="block md:hidden p-3 space-y-2.5">
              {recentInvoices.length === 0 ? (
                <div className="py-6 text-center text-[#78839E] dark:text-[#7781A3] text-sm">
                  لا توجد فواتير صادرة مؤخراً.
                </div>
              ) : (
                recentInvoices.map((inv) => {
                  const customerName = (inv.isQuote && inv.customCustomerName) ? inv.customCustomerName : (customerMap.get(inv.customerId) || 'عميل نقدي');
                  const isPaymentVoucher = !inv.isQuote && inv.items.length === 0 && inv.total === 0;
                  const isFullyPaid = inv.paid >= inv.total;
                  const isPartiallyPaid = inv.paid > 0 && inv.paid < inv.total;
                  const formattedDate = formatArabicDateTime(inv.date);
                  const displayAmount = isPaymentVoucher ? inv.paid : inv.total;

                  return (
                    <div 
                      key={inv.id}
                      className="bg-[#F5F8FF] dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#25203B] rounded-xl p-3 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span dir="ltr" className="inline-block font-mono text-xs font-extrabold text-[#2E74E8] dark:text-[#5496FA] tabular-nums whitespace-nowrap">
                            #{inv.invoiceNumber}
                          </span>
                          {isPaymentVoucher ? (
                            <span className="text-[11px] font-bold text-[#2E74E8] dark:text-[#5496FA] whitespace-nowrap">
                              سند قبض
                            </span>
                          ) : inv.isQuote ? (
                            <span className="text-[11px] font-bold text-[#B0650B] dark:text-[#FAB55A] whitespace-nowrap">
                              عرض سعر
                            </span>
                          ) : (
                            <span className={`text-[11px] font-bold whitespace-nowrap ${isFullyPaid ? 'text-[#0F9D6E] dark:text-emerald-400' : isPartiallyPaid ? 'text-[#B0650B] dark:text-[#FAB55A]' : 'text-[#DC2626] dark:text-red-400'}`}>
                              {isFullyPaid ? 'نقدي' : isPartiallyPaid ? 'جزئي' : 'آجل'}
                            </span>
                          )}
                        </div>
                        <h4 className="font-bold text-[#0A041A] dark:text-[#F4F7FF] text-sm truncate mt-0.5">
                          {customerName}
                        </h4>
                        <span className="text-[11px] text-[#78839E] dark:text-[#7781A3] tabular-nums">
                          {formattedDate}
                        </span>
                      </div>

                      <div className="text-left shrink-0">
                        <span className="font-extrabold text-sm text-[#0A041A] dark:text-[#F4F7FF] tabular-nums block whitespace-nowrap">
                          {displayAmount.toLocaleString()} <span className="text-[10px] font-medium text-[#78839E] dark:text-[#7781A3]">ج.م</span>
                        </span>
                        <Link 
                          to="/invoices" 
                          className="text-[11px] font-bold text-[#2E74E8] dark:text-[#5496FA] hover:underline"
                        >
                          عرض
                        </Link>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop View: Table */}
            <div className="hidden md:block overflow-x-auto">
               <table className="w-full text-sm text-right">
                  <thead className="bg-[#EEF4FE] dark:bg-[#181429] text-[#47516B] dark:text-[#A1ABCA]">
                     <tr>
                        <th className="py-3.5 px-6 font-bold whitespace-nowrap">رقم الفاتورة</th>
                        <th className="py-3.5 px-6 font-bold whitespace-nowrap">العميل</th>
                        <th className="py-3.5 px-6 font-bold whitespace-nowrap">التاريخ والوقت</th>
                        <th className="py-3.5 px-6 font-bold text-center whitespace-nowrap">الحالة / الدفع</th>
                        <th className="py-3.5 px-6 font-bold text-left whitespace-nowrap">المبلغ</th>
                     </tr>
                  </thead>
                   <tbody className="divide-y divide-[#EEF4FE] dark:divide-[#25203B]">
                     {recentInvoices.map((inv) => {
                       const customerName = (inv.isQuote && inv.customCustomerName) ? inv.customCustomerName : (customerMap.get(inv.customerId) || 'عميل نقدي');
                       const isPaymentVoucher = !inv.isQuote && inv.items.length === 0 && inv.total === 0;
                       const isFullyPaid = inv.paid >= inv.total;
                       const isPartiallyPaid = inv.paid > 0 && inv.paid < inv.total;
                       const formattedDate = formatArabicDateTime(inv.date);
                       const displayAmount = isPaymentVoucher ? inv.paid : inv.total;

                       return (
                         <tr key={inv.id} className="hover:bg-[#F5F8FF] dark:hover:bg-[#181429] transition-colors">
                           <td className="py-3.5 px-6 font-mono font-extrabold text-[#2E74E8] dark:text-[#5496FA] tabular-nums whitespace-nowrap">
                             <span dir="ltr" className="inline-block">#{inv.invoiceNumber}</span>
                           </td>
                           <td className="py-3.5 px-6 font-bold text-[#0A041A] dark:text-[#F4F7FF] whitespace-nowrap">{customerName}</td>
                           <td className="py-3.5 px-6 text-[#78839E] dark:text-[#7781A3] tabular-nums whitespace-nowrap">{formattedDate}</td>
                           <td className="py-3.5 px-6 text-center whitespace-nowrap">
                             {isPaymentVoucher ? (
                               <span className="px-2.5 py-1 bg-[#EEF4FE] dark:bg-[#5496FA]/15 text-[#2E74E8] dark:text-[#5496FA] border border-[#5496FA]/30 rounded-lg text-xs font-bold whitespace-nowrap">سند قبض</span>
                             ) : inv.isQuote ? (
                               <span className="px-2.5 py-1 bg-[#FFF6E6] dark:bg-[#FAB55A]/15 text-[#B0650B] dark:text-[#FAB55A] rounded-lg text-xs font-bold whitespace-nowrap">عرض سعر</span>
                             ) : isFullyPaid ? (
                               <span className="px-2.5 py-1 bg-[#ECFDF5] dark:bg-emerald-500/12 text-[#0F9D6E] dark:text-emerald-400 rounded-lg text-xs font-bold whitespace-nowrap">نقدي</span>
                             ) : isPartiallyPaid ? (
                               <span className="px-2.5 py-1 bg-[#FFF6E6] dark:bg-[#FAB55A]/15 text-[#B0650B] dark:text-[#FAB55A] rounded-lg text-xs font-bold whitespace-nowrap">جزئي</span>
                             ) : (
                               <span className="px-2.5 py-1 bg-[#FEF2F2] dark:bg-red-500/12 text-[#DC2626] dark:text-red-400 rounded-lg text-xs font-bold whitespace-nowrap">آجل</span>
                             )}
                           </td>
                           <td className="py-3.5 px-6 font-extrabold text-[#0A041A] dark:text-[#F4F7FF] text-left tabular-nums whitespace-nowrap">{displayAmount.toLocaleString()} <span className="text-xs font-bold text-[#78839E] dark:text-[#7781A3]">ج.م</span></td>
                         </tr>
                       );
                     })}
                     {recentInvoices.length === 0 && (
                       <tr>
                         <td colSpan={5} className="py-8 text-center text-[#78839E] dark:text-[#7781A3]">لا توجد فواتير صادرة مؤخراً.</td>
                       </tr>
                     )}
                  </tbody>
               </table>
            </div>
         </div>

         <div className="bg-white dark:bg-[#110E1E] p-6 rounded-2xl border border-[#E1EAF8] dark:border-[#25203B] flex flex-col items-center justify-between min-h-[300px] relative overflow-hidden text-center col-span-1 transition-colors">
            <div className="w-full flex items-center justify-between">
              <h3 className="font-bold text-base sm:text-lg text-[#0A041A] dark:text-[#F4F7FF]">تنبيهات المخزون الحرج</h3>
              <div className="w-9 h-9 bg-[#FFF6E6] dark:bg-[#FAB55A]/15 rounded-xl flex items-center justify-center text-[#B0650B] dark:text-[#FAB55A] flex-shrink-0" dir="ltr">
                 <AlertTriangle className="w-5 h-5" />
              </div>
            </div>
            
            <div className={`my-6 w-24 h-24 rounded-full flex flex-col items-center justify-center border-4 ${lowStockCount > 0 ? "bg-[#FEF2F2] dark:bg-red-500/12 border-[#FECACA] dark:border-red-900/60 text-[#DC2626] dark:text-red-400" : "bg-[#FFF6E6] dark:bg-[#FAB55A]/15 border-[#FAB55A]/50 text-[#0A041A] dark:text-[#FAB55A]"}`}>
               <span className="text-3xl font-extrabold tabular-nums">{lowStockCount}</span>
               <span className="text-xs font-bold">قطع</span>
            </div>
            
            {lowStockCount === 0 ? (
               <p className="text-center text-[#47516B] dark:text-[#A1ABCA] text-sm font-medium px-2">
                 جميع السلع متوفرة بكمية ممتازة (أعلى من 5 حبات).
               </p>
            ) : (
               <p className="text-center text-[#DC2626] dark:text-red-400 text-sm font-bold px-2">
                 يوجد {lowStockCount} قطع قاربت على النفاذ بالمستودع وتحتاج للطلب فوراً.
               </p>
            )}
         </div>

      </div>

    </div>
  );
}
