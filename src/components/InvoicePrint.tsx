import React, { useMemo } from 'react';
import { Invoice, Customer, InventoryItem, BusinessProfile } from '@/src/context/AppDataContext';
import { MapPin, Phone, ShieldCheck, CheckCircle2, ReceiptText } from 'lucide-react';
import { formatArabicTime, parseFlexibleDate } from '../utils/dateTime';
import { numberToArabicTafqeet } from '../utils/arabicTafqeet';

type InvoicePrintProps = {
  invoice: Invoice;
  customer?: Customer;
  inventory: InventoryItem[];
  profile: BusinessProfile;
  allInvoices?: Invoice[];
};

export default function InvoicePrint({ invoice, customer, inventory, profile, allInvoices = [] }: InvoicePrintProps) {
  const isPaymentVoucher =
    !invoice.isQuote &&
    (invoice.items.length === 0 || String(invoice.invoiceNumber || '').toUpperCase().startsWith('PAY-')) &&
    invoice.total === 0;

  const remaining = invoice.total - invoice.paid;
  const subtotal = invoice.items.reduce((acc, item) => acc + item.quantity * item.price, 0);
  const discountAmount = Math.max(0, subtotal - invoice.total);

  // Accurate historical customer balance calculation for this specific payment voucher
  const paymentBalanceDetails = useMemo(() => {
    const roundMoney = (n: number) => {
      if (!Number.isFinite(n)) return 0;
      const r = Math.round((n + Number.EPSILON) * 100) / 100;
      return Object.is(r, -0) ? 0 : r;
    };

    const paidAmount = roundMoney(Math.max(0, Number(invoice.paid) || 0));
    if (!customer) {
      return {
        previousBalance: paidAmount,
        paidAmount,
        remainingBalance: 0,
      };
    }

    const customerTxs = allInvoices
      .filter((inv) => inv.customerId === customer.id && !inv.isQuote)
      .sort((a, b) => {
        const tA = parseFlexibleDate(a.date)?.getTime() ?? a.createdAt ?? 0;
        const tB = parseFlexibleDate(b.date)?.getTime() ?? b.createdAt ?? 0;
        if (tA !== tB) return tA - tB;
        return (a.createdAt || 0) - (b.createdAt || 0);
      });

    if (customerTxs.length === 0) {
      const rem = roundMoney(Number(customer.balance) || 0);
      return {
        previousBalance: roundMoney(rem + paidAmount),
        paidAmount,
        remainingBalance: rem,
      };
    }

    const totalNetChange = roundMoney(
      customerTxs.reduce(
        (acc, inv) => acc + ((Number(inv.total) || 0) - (Number(inv.paid) || 0)),
        0
      )
    );
    const initialBalance = roundMoney((Number(customer.balance) || 0) - totalNetChange);

    let runningBalance = initialBalance;
    let foundVoucher = false;
    let prevBal = 0;
    let afterBal = 0;

    for (const tx of customerTxs) {
      if (tx.id === invoice.id) {
        prevBal = roundMoney(runningBalance);
        afterBal = roundMoney(runningBalance + ((Number(tx.total) || 0) - (Number(tx.paid) || 0)));
        foundVoucher = true;
        break;
      }
      runningBalance = roundMoney(runningBalance + ((Number(tx.total) || 0) - (Number(tx.paid) || 0)));
    }

    if (!foundVoucher) {
      afterBal = roundMoney(Number(customer.balance) || 0);
      prevBal = roundMoney(afterBal + paidAmount);
    }

    return {
      previousBalance: prevBal,
      paidAmount,
      remainingBalance: afterBal,
    };
  }, [allInvoices, customer, invoice.id, invoice.paid]);

  const formatMixedText = (text: string) => {
    if (!text) return text;
    return text
      .replace(/(\d)([\u0600-\u06FF])/g, '$1 $2')
      .replace(/([\u0600-\u06FF])(\d)/g, '$1 $2');
  };

  const formattedFullDate = useMemo(() => {
    const d = parseFlexibleDate(invoice.date) || new Date();
    return d.toLocaleDateString('ar-EG', { year: 'numeric', month: 'long', day: 'numeric' });
  }, [invoice.date]);

  const formattedSlashDate = useMemo(() => {
    const d = parseFlexibleDate(invoice.date) || new Date();
    return d.toLocaleDateString('ar-EG', { year: 'numeric', month: 'numeric', day: 'numeric' });
  }, [invoice.date]);

  const customerCodeDisplay = useMemo(() => {
    if (invoice.isQuote && invoice.customCustomerName) return '—';
    if (!customer?.serialNumber) return '—';
    const raw = String(customer.serialNumber).trim();
    return raw.toUpperCase().startsWith('CUST-') ? raw : `CUST-${raw}`;
  }, [customer?.serialNumber, invoice.customCustomerName, invoice.isQuote]);

  return (
    <div
      id="invoice-card"
      className="bg-white text-[#1E293B] p-8 w-[850px] max-w-none shadow-lg border border-[#E2E8F0] print:border-none print:shadow-none print:w-full print:max-w-none print:p-2 relative select-none font-sans mx-auto shrink-0 flex flex-col justify-start box-border print:h-auto print:min-h-0"
      dir="rtl"
      style={{
        fontFamily: '"IBM Plex Sans Arabic", "IBM Plex Sans", system-ui, sans-serif',
        backgroundColor: '#ffffff',
        color: '#1E293B',
        boxSizing: 'border-box',
      }}
    >
      {/* Top Main Content Section */}
      <div className="flex-1 flex flex-col print:block">
        {/* Decorative Top Accent Bar in System Brand Colors */}
        <div
          className={`w-full h-2 rounded-t ${
            invoice.isQuote
              ? 'bg-gradient-to-r from-[#FAB55A] to-[#F2A541]'
              : 'bg-gradient-to-r from-[#0A041A] via-[#5496FA] to-[#FAB55A]'
          }`}
          style={{
            height: '8px',
            width: '100%',
            background: invoice.isQuote
              ? 'linear-gradient(to right, #FAB55A, #F2A541)'
              : 'linear-gradient(to right, #0A041A, #5496FA, #FAB55A)',
          }}
        />

        {/* Header Container */}
        <div
          className="flex flex-row justify-between items-start border-b border-[#E1EAF8] pb-5 mb-5 mt-2 print:flex print:flex-row print:justify-between print:items-start"
          style={{
            borderBottom: '1px solid #E1EAF8',
            paddingBottom: '20px',
            marginBottom: '20px',
            display: 'flex',
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
          }}
        >
          {/* Company Profile (Right) */}
          <div
            className="flex items-center gap-3.5 print:flex print:items-center print:gap-3.5"
            style={{ display: 'flex', alignItems: 'center', gap: '14px' }}
          >
            <div
              className="w-13 h-13 p-1 bg-white rounded-xl border border-[#D4E1F5] flex items-center justify-center shadow-sm relative overflow-hidden shrink-0 print:border-none print:shadow-none"
              style={{
                backgroundColor: '#ffffff',
                borderColor: '#D4E1F5',
                width: '52px',
                height: '52px',
                minWidth: '52px',
                minHeight: '52px',
                padding: '4px',
                flex: '0 0 52px',
                boxSizing: 'border-box',
              }}
            >
              <img
                style={{
                  width: '42px',
                  height: '42px',
                  objectFit: 'contain',
                  maxWidth: '42px',
                  maxHeight: '42px',
                  display: 'block',
                  margin: '0 auto',
                }}
                width="42"
                height="42"
                src={profile.logo || '/logo.png'}
                alt="Logo"
                className="w-[42px] h-[42px] object-contain rounded-lg"
                crossOrigin="anonymous"
                referrerPolicy="no-referrer"
              />
            </div>
            <div className="flex flex-col justify-center text-right">
              <h1
                className="text-xl font-black text-[#0A041A]"
                style={{ color: '#0A041A', fontSize: '22px', fontWeight: 900, margin: 0, padding: 0, lineHeight: 1.2 }}
              >
                {profile.name || 'Doctor Tools'}
              </h1>
              {profile.address && (
                <p
                  className="text-[#47516B] text-xs mt-1 flex items-center gap-1.5 justify-start"
                  style={{ color: '#47516B' }}
                >
                  <MapPin className="w-3.5 h-3.5 text-[#5496FA]" /> {profile.address}
                </p>
              )}
              {profile.phone && (
                <p
                  className="text-[#47516B] text-xs mt-0.5 flex items-center gap-1.5 justify-start"
                  dir="rtl"
                  style={{ color: '#47516B' }}
                >
                  <Phone className="w-3.5 h-3.5 text-[#5496FA]" />{' '}
                  <span className="font-bold font-mono text-[#0A041A]" dir="ltr" style={{ color: '#0A041A' }}>
                    {profile.phone}
                  </span>
                </p>
              )}
            </div>
          </div>

          {/* Document Title & Quick Specs (Left) */}
          <div
            className="flex flex-col justify-start items-end border-r border-[#E1EAF8] pr-6 mr-2 text-left print:flex print:flex-col print:items-end print:justify-start"
            style={{
              borderRight: '1px solid #E1EAF8',
              paddingRight: '24px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-end',
              justifyContent: 'flex-start',
            }}
          >
            <div className="text-left">
              <div
                className={`inline-block text-xs font-bold px-3 py-0.5 rounded-lg mb-1 border ${
                  invoice.isQuote
                    ? 'bg-[#FFF6E6] text-[#0A041A] border-[#FAB55A]'
                    : 'bg-[#EEF4FE] text-[#2E74E8] border-[#D4E1F5]'
                }`}
                style={{
                  backgroundColor: invoice.isQuote ? '#FFF6E6' : '#EEF4FE',
                  color: invoice.isQuote ? '#0A041A' : '#2E74E8',
                  borderColor: invoice.isQuote ? '#FAB55A' : '#D4E1F5',
                }}
              >
                {isPaymentVoucher
                  ? 'سند قبض وتحصيل نقدية'
                  : invoice.isQuote
                  ? 'عرض سعر معتمد'
                  : 'فاتورة مبيعات معتمدة'}
              </div>
              <h2
                className="text-2xl font-extrabold text-[#0A041A]"
                style={{ color: '#0A041A', fontSize: '24px', fontWeight: 800 }}
              >
                {isPaymentVoucher ? 'سند قبض رقم' : invoice.isQuote ? 'عرض سعر رقم' : 'فاتورة رقم'}
              </h2>
              <p
                className="font-mono text-lg font-black text-[#2E74E8] mt-0.5 tracking-wider tabular-nums"
                dir="ltr"
                style={{ color: '#2E74E8', fontSize: '18px', fontWeight: 900 }}
              >
                #{invoice.invoiceNumber}
              </p>
            </div>
            <div className="text-left mt-1 text-[#47516B] space-y-0.5" style={{ color: '#47516B' }}>
              <p className="text-xs font-semibold">
                التاريخ:{' '}
                <span className="font-bold text-[#0A041A] font-mono tabular-nums" style={{ color: '#0A041A' }}>
                  {formattedFullDate}
                </span>
              </p>
              <p className="text-xs font-semibold">
                الوقت:{' '}
                <span className="font-bold text-[#0A041A] font-mono tabular-nums" style={{ color: '#0A041A' }}>
                  {formatArabicTime(invoice.date)}
                </span>
              </p>
            </div>
          </div>
        </div>

        {/* Customer Info Card */}
        <div
          className="bg-[#F5F8FF] rounded-xl border border-[#E1EAF8] p-4 mb-5 grid grid-cols-3 gap-4 items-center"
          style={{
            backgroundColor: '#F5F8FF',
            border: '1px solid #E1EAF8',
            borderRadius: '12px',
            padding: '16px 20px',
            marginBottom: '20px',
          }}
        >
          <div className="text-right">
            <span className="text-[#78839E] text-xs font-bold block mb-1" style={{ color: '#78839E' }}>
              العميل الكريم
            </span>
            <p
              className="font-extrabold text-sm sm:text-base text-[#0A041A]"
              style={{ color: '#0A041A', fontWeight: 800 }}
            >
              {invoice.isQuote && invoice.customCustomerName
                ? invoice.customCustomerName
                : customer?.name || 'عميل نقدي'}
            </p>
          </div>
          <div className="text-center border-x border-[#E1EAF8] px-3" style={{ borderLeft: '1px solid #E1EAF8', borderRight: '1px solid #E1EAF8' }}>
            <span className="text-[#78839E] text-xs font-bold block mb-1" style={{ color: '#78839E' }}>
              رقم الهاتف
            </span>
            <p
              className="font-mono font-bold text-xs sm:text-sm text-[#0A041A] tabular-nums"
              dir="ltr"
              style={{ color: '#0A041A' }}
            >
              {invoice.isQuote && invoice.customCustomerName ? '—' : customer?.phone || '—'}
            </p>
          </div>
          <div className="text-left">
            <span className="text-[#78839E] text-xs font-bold block mb-1" style={{ color: '#78839E' }}>
              كود العميل
            </span>
            <p
              className="font-mono font-bold text-xs sm:text-sm text-[#2E74E8] tabular-nums"
              dir="ltr"
              style={{ color: '#2E74E8' }}
            >
              {customerCodeDisplay}
            </p>
          </div>
        </div>

        {isPaymentVoucher ? (
          /* ==================== PAYMENT RECEIPT VOUCHER LAYOUT (SYSTEM BRAND PALETTE) ==================== */
          <div className="space-y-5">
            {/* 1. Collected Amount Highlight Banner in System Blue & Navy */}
            <div
              className="rounded-2xl border border-[#C4D9FB] bg-[#EEF4FE] p-5 flex flex-row items-center justify-between gap-6"
              style={{
                backgroundColor: '#EEF4FE',
                border: '1px solid #C4D9FB',
                borderRadius: '16px',
                padding: '20px 24px',
                display: 'flex',
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              {/* Right side: Collected Amount & Tafqeet */}
              <div className="text-right space-y-1.5">
                <div className="flex items-center gap-1.5 text-[#2E74E8]" style={{ color: '#2E74E8' }}>
                  <CheckCircle2 className="w-4 h-4 text-[#2E74E8] shrink-0" />
                  <span className="text-xs font-extrabold">المبلغ المحصل والمقبوض بهذا السند</span>
                </div>
                <div className="flex items-baseline gap-2.5">
                  <span
                    className="font-mono text-3xl sm:text-4xl font-black text-[#0A041A] tabular-nums tracking-tight"
                    dir="ltr"
                    style={{ color: '#0A041A', fontSize: '34px', fontWeight: 900 }}
                  >
                    {paymentBalanceDetails.paidAmount.toLocaleString()}
                  </span>
                  <span className="text-base font-extrabold text-[#2E74E8]" style={{ color: '#2E74E8' }}>
                    جنيه مصري (ج.م)
                  </span>
                </div>
                <p className="text-xs font-bold text-[#47516B]" style={{ color: '#47516B' }}>
                  {numberToArabicTafqeet(paymentBalanceDetails.paidAmount)}
                </p>
              </div>

              {/* Left side: Payment Method & Statement Info Box */}
              <div
                className="bg-white rounded-xl border border-[#D4E1F5] px-5 py-3.5 text-right shrink-0 min-w-[260px] space-y-1.5"
                style={{
                  backgroundColor: '#ffffff',
                  border: '1px solid #D4E1F5',
                  borderRadius: '12px',
                  padding: '14px 20px',
                }}
              >
                <div className="flex items-center justify-between gap-3 text-xs">
                  <span className="text-[#78839E] font-bold" style={{ color: '#78839E' }}>
                    طريقة السداد:
                  </span>
                  <span className="font-extrabold text-[#0A041A]" style={{ color: '#0A041A' }}>
                    نقداً بالخزينة
                  </span>
                </div>
                <div
                  className="border-t border-[#EEF4FE] pt-1.5 flex items-center justify-between gap-3 text-xs"
                  style={{ borderTop: '1px solid #EEF4FE', paddingTop: '6px' }}
                >
                  <span className="text-[#78839E] font-bold" style={{ color: '#78839E' }}>
                    البيان:
                  </span>
                  <span className="font-extrabold text-[#2E74E8]" style={{ color: '#2E74E8' }}>
                    سداد دفعة نقدية لحساب الفواتير
                  </span>
                </div>
              </div>
            </div>

            {/* 2. Financial Movement & Customer Account Ledger Table */}
            <div
              className="rounded-2xl border border-[#E1EAF8] overflow-hidden bg-white"
              style={{ border: '1px solid #E1EAF8', borderRadius: '16px', backgroundColor: '#ffffff' }}
            >
              {/* Navy Table Title Bar */}
              <div
                className="bg-[#0A041A] text-white px-5 py-3 flex items-center justify-between"
                style={{
                  backgroundColor: '#0A041A',
                  color: '#ffffff',
                  padding: '12px 20px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <div className="flex items-center gap-2">
                  <ReceiptText className="w-4 h-4 text-[#5496FA]" />
                  <h3 className="text-sm font-extrabold text-white" style={{ color: '#ffffff', margin: 0 }}>
                    ملخص الحركة المالية وحساب العميل
                  </h3>
                </div>
                <span
                  className="text-xs font-bold text-[#FAB55A] tabular-nums"
                  style={{ color: '#FAB55A' }}
                >
                  السند: <span dir="ltr" className="inline-block font-mono">#{invoice.invoiceNumber}</span>
                </span>
              </div>

              <table className="w-full text-right border-collapse" style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr
                    className="bg-[#F5F8FF] border-b border-[#E1EAF8] text-[#47516B]"
                    style={{ backgroundColor: '#F5F8FF', borderBottom: '1px solid #E1EAF8', color: '#47516B' }}
                  >
                    <th className="py-3 px-5 text-xs font-extrabold text-right">بيان الحركة المالية</th>
                    <th className="py-3 px-5 text-xs font-extrabold text-center w-44">التاريخ</th>
                    <th className="py-3 px-5 text-xs font-extrabold text-left w-48">المبلغ (ج.م)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E1EAF8]" style={{ backgroundColor: '#ffffff' }}>
                  {/* Row 1: Previous Balance */}
                  <tr style={{ borderBottom: '1px solid #E1EAF8', backgroundColor: '#ffffff' }}>
                    <td className="py-3.5 px-5 text-xs sm:text-sm font-extrabold text-[#0A041A]" style={{ color: '#0A041A' }}>
                      1. رصيد العميل السابق (قبل هذا السند)
                    </td>
                    <td
                      className="py-3.5 px-5 text-center font-mono text-xs font-bold text-[#47516B] tabular-nums"
                      style={{ color: '#47516B' }}
                    >
                      {formattedSlashDate}
                    </td>
                    <td className="py-3.5 px-5 text-left font-mono text-sm font-extrabold text-[#0A041A] tabular-nums">
                      <div className="inline-flex items-center gap-1" dir="ltr" style={{ color: '#0A041A' }}>
                        <span>{paymentBalanceDetails.previousBalance.toLocaleString()}</span>
                        <span dir="rtl" className="text-xs font-bold text-[#47516B]">
                          ج.م
                        </span>
                      </div>
                    </td>
                  </tr>

                  {/* Row 2: Amount Paid in this Voucher */}
                  <tr
                    className="bg-[#EEF4FE]/75"
                    style={{ borderBottom: '1px solid #E1EAF8', backgroundColor: '#F0F6FF' }}
                  >
                    <td className="py-3.5 px-5 text-xs sm:text-sm font-extrabold text-[#2E74E8]" style={{ color: '#2E74E8' }}>
                      <div className="flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4 text-[#2E74E8] shrink-0" />
                        <span>2. المبلغ الذي سدده العميل (بهذا السند)</span>
                      </div>
                    </td>
                    <td
                      className="py-3.5 px-5 text-center font-mono text-xs font-bold text-[#2E74E8] tabular-nums"
                      style={{ color: '#2E74E8' }}
                    >
                      {formattedSlashDate}
                    </td>
                    <td className="py-3.5 px-5 text-left font-mono text-sm font-black text-[#2E74E8] tabular-nums">
                      <div className="inline-flex items-center gap-1" dir="ltr" style={{ color: '#2E74E8' }}>
                        <span>-{paymentBalanceDetails.paidAmount.toLocaleString()}</span>
                        <span dir="rtl" className="text-xs font-bold">
                          ج.م
                        </span>
                      </div>
                    </td>
                  </tr>

                  {/* Row 3: Remaining Balance */}
                  <tr style={{ backgroundColor: '#ffffff' }}>
                    <td className="py-3.5 px-5 text-xs sm:text-sm font-black text-[#0A041A]" style={{ color: '#0A041A' }}>
                      3. الرصيد المتبقي بذمة العميل
                    </td>
                    <td
                      className="py-3.5 px-5 text-center font-mono text-xs font-bold text-[#78839E]"
                      style={{ color: '#78839E' }}
                    >
                      —
                    </td>
                    <td className="py-3.5 px-5 text-left font-mono text-sm font-black tabular-nums">
                      <div
                        className="inline-flex items-center gap-1"
                        dir="ltr"
                        style={{
                          color:
                            paymentBalanceDetails.remainingBalance > 0
                              ? '#DC2626'
                              : paymentBalanceDetails.remainingBalance < 0
                              ? '#0F9D6E'
                              : '#0A041A',
                        }}
                      >
                        <span>{Math.abs(paymentBalanceDetails.remainingBalance).toLocaleString()}</span>
                        <span dir="rtl" className="text-xs font-bold">
                          ج.م
                        </span>
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* 3. Account Settlement Summary Cards After Payment */}
            <div
              className="rounded-2xl border border-[#E1EAF8] bg-[#F5F8FF] p-5 space-y-4"
              style={{
                backgroundColor: '#F5F8FF',
                border: '1px solid #E1EAF8',
                borderRadius: '16px',
                padding: '18px 20px',
              }}
            >
              <div className="flex items-center justify-between border-b border-[#E1EAF8] pb-3" style={{ borderBottom: '1px solid #E1EAF8', paddingBottom: '10px' }}>
                <div className="flex items-center gap-2 text-[#0A041A]" style={{ color: '#0A041A' }}>
                  <ReceiptText className="w-4 h-4 text-[#2E74E8]" />
                  <h4 className="text-xs sm:text-sm font-extrabold">ملخص وتصفية الحساب المالي بعد السداد</h4>
                </div>
                <span className="text-xs font-bold text-[#78839E] tabular-nums" style={{ color: '#78839E' }}>
                  سند قبض رقم <span dir="ltr" className="inline-block font-mono">#{invoice.invoiceNumber}</span>
                </span>
              </div>

              <div className="grid grid-cols-3 gap-3.5">
                {/* Box 1: Previous Balance */}
                <div
                  className="bg-white rounded-xl border border-[#E1EAF8] px-3.5 py-4 flex flex-col justify-between"
                  style={{ backgroundColor: '#ffffff', border: '1px solid #E1EAF8', borderRadius: '12px', padding: '14px 14px' }}
                >
                  <span
                    className="text-xs font-extrabold text-[#47516B] block mb-2.5 whitespace-nowrap"
                    style={{ color: '#47516B', whiteSpace: 'nowrap' }}
                  >
                    رصيد العميل السابق (قبل السند):
                  </span>
                  <div className="flex items-baseline justify-between pt-1">
                    <span
                      className="font-mono text-xl font-black text-[#0A041A] tabular-nums"
                      dir="ltr"
                      style={{ color: '#0A041A', fontSize: '21px', fontWeight: 900 }}
                    >
                      {paymentBalanceDetails.previousBalance.toLocaleString()}
                    </span>
                    <span className="text-xs font-bold text-[#78839E]" style={{ color: '#78839E' }}>
                      ج.م
                    </span>
                  </div>
                </div>

                {/* Box 2: Paid in this Voucher */}
                <div
                  className="bg-[#EEF4FE] rounded-xl border border-[#B8D3FB] px-3.5 py-4 flex flex-col justify-between"
                  style={{ backgroundColor: '#EEF4FE', border: '1px solid #B8D3FB', borderRadius: '12px', padding: '14px 14px' }}
                >
                  <div className="flex items-center gap-1.5 text-[#2E74E8] mb-2.5" style={{ color: '#2E74E8' }}>
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span className="text-xs font-extrabold whitespace-nowrap" style={{ whiteSpace: 'nowrap' }}>
                      المبلغ المسدد بهذا السند:
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between pt-1">
                    <span
                      className="font-mono text-xl font-black text-[#2E74E8] tabular-nums"
                      dir="ltr"
                      style={{ color: '#2E74E8', fontSize: '21px', fontWeight: 900 }}
                    >
                      -{paymentBalanceDetails.paidAmount.toLocaleString()}
                    </span>
                    <span className="text-xs font-bold text-[#2E74E8]" style={{ color: '#2E74E8' }}>
                      ج.م
                    </span>
                  </div>
                </div>

                {/* Box 3: Remaining Balance */}
                <div
                  className={`rounded-xl border px-3.5 py-4 flex flex-col justify-between ${
                    paymentBalanceDetails.remainingBalance > 0
                      ? 'bg-[#FEF2F2] border-[#FECACA]'
                      : 'bg-white border-[#E1EAF8]'
                  }`}
                  style={{
                    backgroundColor: paymentBalanceDetails.remainingBalance > 0 ? '#FEF2F2' : '#ffffff',
                    border: paymentBalanceDetails.remainingBalance > 0 ? '1px solid #FECACA' : '1px solid #E1EAF8',
                    borderRadius: '12px',
                    padding: '14px 14px',
                  }}
                >
                  <div className="flex items-center justify-between gap-1.5 mb-2.5">
                    <span
                      className="text-[11.5px] font-extrabold whitespace-nowrap"
                      style={{
                        color: paymentBalanceDetails.remainingBalance > 0 ? '#B91C1C' : '#0A041A',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      الرصيد المتبقي بذمة العميل:
                    </span>
                    <span
                      className="text-[10px] font-extrabold px-2 py-0.5 rounded-md bg-white border whitespace-nowrap shrink-0"
                      style={{
                        backgroundColor: '#ffffff',
                        borderColor: paymentBalanceDetails.remainingBalance > 0 ? '#FECACA' : '#E1EAF8',
                        color: paymentBalanceDetails.remainingBalance > 0 ? '#DC2626' : '#0F9D6E',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {paymentBalanceDetails.remainingBalance > 0
                        ? 'متبقي عليه'
                        : paymentBalanceDetails.remainingBalance < 0
                        ? 'دائن له'
                        : 'خالص'}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between pt-1">
                    <span
                      className="font-mono text-xl font-black tabular-nums"
                      dir="ltr"
                      style={{
                        color: paymentBalanceDetails.remainingBalance > 0 ? '#DC2626' : '#0A041A',
                        fontSize: '21px',
                        fontWeight: 900,
                      }}
                    >
                      {Math.abs(paymentBalanceDetails.remainingBalance).toLocaleString()}
                    </span>
                    <span
                      className="text-xs font-bold"
                      style={{ color: paymentBalanceDetails.remainingBalance > 0 ? '#DC2626' : '#78839E' }}
                    >
                      ج.م
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* 4. Payment Verification & Accreditation Box */}
            <div
              className="bg-[#EEF4FE] rounded-xl border border-[#D4E1F5] p-4 text-right"
              style={{ backgroundColor: '#EEF4FE', border: '1px solid #D4E1F5', borderRadius: '12px', padding: '14px 18px' }}
            >
              <h4
                className="text-xs sm:text-sm font-extrabold text-[#0A041A] mb-1 flex items-center gap-1.5"
                style={{ color: '#0A041A' }}
              >
                <ShieldCheck className="w-4 h-4 text-[#2E74E8]" /> اعتماد وصحة السداد
              </h4>
              <p className="text-xs text-[#47516B] leading-relaxed" style={{ color: '#47516B', lineHeight: '1.6' }}>
                تم قيد هذا المبلغ بحساب العميل رسمياً وتحديث رصيد الحساب المالي. هذا المستند يعد إيصالاً نقدياً رسمياً معتمداً من إدارة المبيعات والحسابات.
              </p>
            </div>
          </div>
        ) : (
          /* ==================== STANDARD SALES INVOICE / QUOTE LAYOUT ==================== */
          <>
            {/* Items Table Container */}
            <div
              className="rounded-xl border border-[#E1EAF8] mb-5 overflow-hidden print:overflow-visible print:border-none"
              style={{ border: '1px solid #E1EAF8', borderRadius: '12px', marginBottom: '20px' }}
            >
              <table className="w-full text-right border-collapse" style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead className="print:table-header-group">
                  <tr
                    className="bg-[#0A041A] text-white print:bg-transparent print:text-black print:border-b-2 print:border-black"
                    style={{ backgroundColor: '#0A041A', color: '#ffffff' }}
                  >
                    <th className="py-2.5 px-3 text-xs font-extrabold text-center w-12 print:px-1">م</th>
                    <th className="py-2.5 px-3 text-xs sm:text-sm font-extrabold print:px-1">البيان / الصنف</th>
                    <th className="py-2.5 px-3 text-xs font-extrabold text-center w-20 print:px-1">الكمية</th>
                    <th className="py-2.5 px-3 text-xs font-extrabold text-center w-28 print:px-1">سعر الوحدة</th>
                    <th className="py-2.5 px-3 text-xs font-extrabold text-left w-32 print:px-1">الإجمالي</th>
                  </tr>
                </thead>
                <tbody
                  className="divide-y divide-[#E1EAF8] bg-white print:table-row-group"
                  style={{ backgroundColor: '#ffffff' }}
                >
                  {invoice.items.slice(0).map((item, idx) => {
                    const invItem = inventory.find((i) => i.id === item.itemId);
                    const lineTotal = item.quantity * item.price;
                    const rowBg = idx % 2 === 0 ? '#ffffff' : '#F5F8FF';
                    return (
                      <tr
                        key={idx}
                        className="hover:bg-[#F5F8FF] transition-colors duration-150 break-inside-avoid"
                        style={{ backgroundColor: rowBg, borderBottom: '1px solid #E1EAF8' }}
                      >
                        <td
                          className="py-2.5 px-3 text-center font-mono font-bold text-[#78839E] text-xs sm:text-sm print:text-black"
                          style={{ color: '#78839E', backgroundColor: rowBg, padding: '10px 12px' }}
                        >
                          {idx + 1}
                        </td>
                        <td
                          className="py-2.5 px-3 align-top text-right"
                          style={{ backgroundColor: rowBg, padding: '10px 12px' }}
                        >
                          <span
                            className="font-bold text-[#0A041A] text-xs sm:text-sm"
                            style={{ color: '#0A041A', fontWeight: 700 }}
                          >
                            {formatMixedText(invItem?.name || 'صنف محذوف')}
                          </span>
                          {invItem?.code && (
                            <>
                              <br />
                              <span
                                className="font-mono text-[11px] text-[#78839E] print:text-gray-700 mt-0.5 inline-block"
                                dir="ltr"
                                style={{ color: '#78839E' }}
                              >
                                {invItem.code}
                              </span>
                            </>
                          )}
                        </td>
                        <td
                          className="py-2.5 px-3 text-center font-mono font-extrabold text-[#47516B] text-xs sm:text-sm print:text-black"
                          style={{ color: '#47516B', backgroundColor: rowBg, padding: '10px 12px' }}
                        >
                          {item.quantity}
                        </td>
                        <td
                          className="py-2.5 px-3 text-center font-mono font-bold text-[#47516B] text-xs sm:text-sm print:text-black"
                          dir="ltr"
                          style={{ color: '#47516B', backgroundColor: rowBg, padding: '10px 12px' }}
                        >
                          {item.price.toLocaleString()}
                        </td>
                        <td
                          className="py-2.5 px-3 text-left font-mono font-extrabold text-[#0A041A] text-xs sm:text-sm print:text-black"
                          style={{ color: '#0A041A', backgroundColor: rowBg, padding: '10px 12px' }}
                        >
                          <div className="inline-flex items-center gap-1" dir="ltr" style={{ color: '#0A041A' }}>
                            <span style={{ color: '#0A041A' }}>{lineTotal.toLocaleString()}</span>
                            <span dir="rtl" style={{ color: '#0A041A' }}>
                              ج.م
                            </span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Totals Section */}
            <div className="grid grid-cols-2 gap-5 items-end mb-6 pt-2 break-inside-avoid" style={{ marginBottom: '24px' }}>
              {/* Left: Notes / Remarks */}
              <div
                className="bg-[#EEF4FE] rounded-xl border border-[#D4E1F5] p-4 text-right"
                style={{ backgroundColor: '#EEF4FE', border: '1px solid #D4E1F5', borderRadius: '12px', padding: '16px' }}
              >
                <h4
                  className="text-xs sm:text-sm font-bold text-[#0A041A] mb-1.5 flex items-center gap-1.5"
                  style={{ color: '#0A041A' }}
                >
                  <ShieldCheck className="w-4 h-4 text-[#5496FA]" />{' '}
                  {invoice.isQuote ? 'ملاحظات عرض السعر' : 'ضمان وجودة متميزة'}
                </h4>
                <p
                  className="text-[11px] sm:text-xs text-[#47516B] leading-relaxed"
                  style={{ color: '#47516B', lineHeight: '1.5' }}
                >
                  {invoice.isQuote
                    ? 'الأسعار الموضحة أعلاه سارية لمدة 7 أيام من تاريخ إطلاق عرض السعر، وتعتبر الفاتورة نافذة فور الاعتماد والتوريد. نشكر ثقتكم الغالية بنا!'
                    : 'لا ترد أو تستبدل البضاعة المباعة إلا في حالة وجود عيب صناعة واضح، وذلك خلال 14 يوماً من تاريخ الفاتورة بشرط سلامة العبوة وإحضار الفاتورة الأصلية. نشكر ثقتكم الغالية بنا دائماً!'}
                </p>
              </div>

              {/* Right: Totals Summary */}
              <div
                className="bg-[#F5F8FF] rounded-xl border border-[#E1EAF8] p-4 space-y-2 shadow-sm text-right"
                style={{ backgroundColor: '#F5F8FF', border: '1px solid #E1EAF8', borderRadius: '12px', padding: '16px' }}
              >
                {discountAmount > 0 && (
                  <div
                    className="flex justify-between items-center text-[#47516B] border-b border-[#E1EAF8] pb-1.5 text-xs font-semibold"
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      color: '#47516B',
                      borderBottom: '1px solid #E1EAF8',
                      paddingBottom: '6px',
                    }}
                  >
                    <span>الإجمالي قبل الخصم:</span>
                    <div
                      className="font-mono text-xs text-[#47516B] inline-flex items-center gap-1"
                      dir="ltr"
                      style={{ color: '#47516B' }}
                    >
                      <span>{subtotal.toLocaleString()}</span>
                      <span dir="rtl">ج.م</span>
                    </div>
                  </div>
                )}

                {discountAmount > 0 && (
                  <div
                    className="flex justify-between items-center text-[#DC2626] border-b border-[#E1EAF8] pb-1.5 text-xs font-bold bg-[#FEF2F2] px-2.5 py-1 rounded-md border border-[#FECACA]"
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      color: '#DC2626',
                      backgroundColor: '#FEF2F2',
                      border: '1px solid #FECACA',
                      borderRadius: '6px',
                      padding: '4px 10px',
                    }}
                  >
                    <span className="flex items-center gap-1">
                      <span>الخصم المطبق</span>
                      {invoice.discountValue && invoice.discountType === 'percentage' ? (
                        <span
                          className="text-[10px] bg-[#FECACA] text-[#B91C1C] px-1 py-0.2 rounded font-mono"
                          style={{ backgroundColor: '#FECACA', color: '#B91C1C' }}
                        >
                          ({invoice.discountValue}%)
                        </span>
                      ) : invoice.discountValue && invoice.discountType === 'fixed' ? (
                        <span
                          className="text-[10px] bg-[#FECACA] text-[#B91C1C] px-1 py-0.2 rounded font-sans"
                          style={{ backgroundColor: '#FECACA', color: '#B91C1C' }}
                        >
                          (مبلغ ثابت)
                        </span>
                      ) : (
                        ''
                      )}
                      :
                    </span>
                    <div className="font-mono text-xs inline-flex items-center gap-1" dir="ltr" style={{ color: '#DC2626' }}>
                      <span>-{discountAmount.toLocaleString()}</span>
                      <span dir="rtl">ج.م</span>
                    </div>
                  </div>
                )}

                <div
                  className="flex justify-between items-center text-[#0A041A] border-b border-[#E1EAF8] pb-1.5 text-xs font-bold"
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    color: '#0A041A',
                    borderBottom: '1px solid #E1EAF8',
                    paddingBottom: '6px',
                  }}
                >
                  <span>
                    {invoice.isQuote
                      ? discountAmount > 0
                        ? 'إجمالي عرض السعر بعد الخصم:'
                        : 'إجمالي عرض السعر:'
                      : discountAmount > 0
                      ? 'الإجمالي النهائي بعد الخصم:'
                      : 'إجمالي الفاتورة:'}
                  </span>
                  <div
                    className="font-mono text-sm sm:text-base font-black text-[#0A041A] inline-flex items-center gap-1"
                    dir="ltr"
                    style={{ color: '#0A041A', fontWeight: 900 }}
                  >
                    <span>{invoice.total.toLocaleString()}</span>
                    <span dir="rtl">ج.م</span>
                  </div>
                </div>
                {!invoice.isQuote && (
                  <>
                    <div
                      className="flex justify-between items-center text-[#0F9D6E] border-b border-[#E1EAF8] pb-1.5 text-xs font-bold"
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        color: '#0F9D6E',
                        borderBottom: '1px solid #E1EAF8',
                        paddingBottom: '6px',
                      }}
                    >
                      <span>المبلغ المدفوع:</span>
                      <div
                        className="font-mono text-xs sm:text-sm inline-flex items-center gap-1"
                        dir="ltr"
                        style={{ color: '#0F9D6E' }}
                      >
                        <span>{invoice.paid.toLocaleString()}</span>
                        <span dir="rtl">ج.م</span>
                      </div>
                    </div>
                    <div
                      className="flex justify-between items-center pt-0.5"
                      style={{ display: 'flex', justifyContent: 'space-between' }}
                    >
                      <span className="text-xs font-black text-[#0A041A]" style={{ color: '#0A041A', fontWeight: 900 }}>
                        المبلغ المتبقي:
                      </span>
                      <div
                        className={`font-mono text-sm sm:text-base font-black ${
                          remaining > 0 ? 'text-[#DC2626]' : 'text-[#5496FA]'
                        } inline-flex items-center gap-1`}
                        dir="ltr"
                        style={{ color: remaining > 0 ? '#DC2626' : '#5496FA', fontWeight: 900 }}
                      >
                        <span>{remaining.toLocaleString()}</span>
                        <span dir="rtl">ج.م</span>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Bottom Footer Section: Signatures & Developer Bar */}
      <div
        className="mt-8 pt-4 border-t border-[#E1EAF8] break-inside-avoid space-y-4"
        style={{ borderTop: '1px solid #E1EAF8', paddingTop: '16px', marginTop: '32px' }}
      >
        <div className="flex justify-between items-center text-xs" style={{ display: 'flex', justifyContent: 'space-between' }}>
          <div className="text-center w-36">
            <p className="text-[#78839E] text-[11px] font-bold mb-3" style={{ color: '#78839E', marginBottom: '12px' }}>
              إمضاء العميل
            </p>
            <div className="border-b border-[#D4E1F5] w-full h-4" style={{ borderBottom: '1px solid #D4E1F5' }} />
          </div>
          <div className="text-center">
            <p className="font-extrabold text-xs sm:text-sm text-[#0A041A]" style={{ color: '#0A041A', fontWeight: 800 }}>
              شكراً جزيلاً لتعاملكم معنا!
            </p>
            <p className="text-[11px] text-[#47516B] mt-0.5" style={{ color: '#47516B' }}>
              {profile.name || 'Doctor Tools'} — إدارة المبيعات والحسابات
            </p>
          </div>
          <div className="text-center w-36">
            <p className="text-[#78839E] text-[11px] font-bold mb-3" style={{ color: '#78839E', marginBottom: '12px' }}>
              إمضاء الحسابات
            </p>
            <div className="border-b border-[#D4E1F5] w-full h-4" style={{ borderBottom: '1px solid #D4E1F5' }} />
          </div>
        </div>

        {/* Professional Developer Footer Bar */}
        <div
          className="flex flex-row justify-between items-center text-xs text-[#47516B] px-4 py-2.5 bg-[#F5F8FF] rounded-lg border border-[#E1EAF8]"
          style={{
            padding: '10px 16px',
            backgroundColor: '#F5F8FF',
            border: '1px solid #E1EAF8',
            borderRadius: '8px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <div
            className="font-mono font-bold text-[#78839E] text-[11px]"
            dir="ltr"
            style={{
              color: '#78839E',
              fontFamily: '"IBM Plex Mono", "IBM Plex Sans Arabic", monospace',
              fontWeight: 700,
              fontSize: '11px',
            }}
          >
            ALL RIGHTS RESERVED © 2026
          </div>
          <div
            className="font-extrabold text-[#5496FA] text-xs flex items-center gap-1.5"
            dir="ltr"
            style={{ color: '#5496FA', fontWeight: 800, fontSize: '12px' }}
          >
            <span>Developed by Fox Tech</span>
          </div>
          <div
            className="font-mono font-bold text-[#0A041A] text-xs flex items-center gap-1.5"
            dir="ltr"
            style={{
              color: '#0A041A',
              fontFamily: '"IBM Plex Mono", "IBM Plex Sans Arabic", monospace',
              fontWeight: 700,
              fontSize: '12px',
            }}
          >
            <Phone className="w-3.5 h-3.5 text-[#5496FA]" />
            <span>01034859313</span>
          </div>
        </div>
      </div>
    </div>
  );
}
