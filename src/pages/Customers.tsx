import React, { useState, useMemo, useRef } from 'react';
import { Plus, Search, Users as UsersIcon, X, History, User, Banknote, Edit2, Trash2, Printer, MessageCircle, Share2, Loader2, Download, FileText } from 'lucide-react';
import { jsPDF } from 'jspdf';
import { useAppData, Customer } from '@/src/context/AppDataContext';
import { captureElementToCanvas, canvasToBlobAsync } from '../utils/canvasCapture';
import ConfirmDeleteModal from '../components/ConfirmDeleteModal';
import DateTimeField from '../components/DateTimeField';
import InvoicePrint from '../components/InvoicePrint';
import { toDateTimeLocalValue, fromDateTimeLocalValue, formatArabicDateTime, getRecordTimestamp, parseFlexibleTimestamp } from '../utils/dateTime';
import { formatWhatsAppPhone } from '../utils/whatsapp';

const roundMoney = (val: number): number => {
  const rounded = Math.round((Number(val) || 0) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
};

export default function Customers() {
  const { customers, invoices, inventory, addCustomer, updateCustomer, deleteCustomer, recordCustomerPayment, businessProfile } = useAppData();
  const [searchTerm, setSearchTerm] = useState('');
  
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [selectedCustomerState, setSelectedCustomer] = useState<Customer | null>(null);
  const selectedCustomer = useMemo(
    () => (selectedCustomerState ? customers.find(c => c.id === selectedCustomerState.id) ?? selectedCustomerState : null),
    [customers, selectedCustomerState]
  );
  
  const [paymentCustomerState, setPaymentCustomer] = useState<Customer | null>(null);
  const paymentCustomer = useMemo(
    () => (paymentCustomerState ? customers.find(c => c.id === paymentCustomerState.id) ?? paymentCustomerState : null),
    [customers, paymentCustomerState]
  );
  const [paymentAmount, setPaymentAmount] = useState<number | ''>('');
  const [paymentDate, setPaymentDate] = useState<string>(() => toDateTimeLocalValue());
  const [isSubmittingPayment, setIsSubmittingPayment] = useState(false);
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);
  const [printingVoucherId, setPrintingVoucherId] = useState<string | null>(null);
  const [isExportingVoucher, setIsExportingVoucher] = useState(false);
  const voucherPrintRef = useRef<HTMLDivElement>(null);

  const printingVoucher = printingVoucherId ? invoices.find(i => i.id === printingVoucherId) : null;
  const printingVoucherCustomer = printingVoucher ? customers.find(c => c.id === printingVoucher.customerId) : undefined;
  
  const [newCustomer, setNewCustomer] = useState<{
    name: string;
    phone: string;
    balance: number | string;
    date: string;
  }>({
    name: '', phone: '', balance: '', date: toDateTimeLocalValue()
  });

  const filteredCustomers = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    const baseList = [...customers].sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));
    if (!term) return baseList;
    return baseList.filter(c => 
      (c.name && c.name.toLowerCase().includes(term)) || 
      (c.phone && c.phone.includes(term)) ||
      (c.serialNumber && c.serialNumber.toLowerCase().includes(term))
    );
  }, [customers, searchTerm]);

  const handleAddCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        name: newCustomer.name,
        phone: newCustomer.phone,
        balance: Number(newCustomer.balance) || 0,
        date: fromDateTimeLocalValue(newCustomer.date),
      };
      if (editingCustomer) {
        await updateCustomer(editingCustomer.id, payload);
      } else {
        await addCustomer(payload);
      }
      closeModal();
    } catch (err) {
      console.error(err);
      alert('حدث خطأ: ' + String(err));
    }
  };

  const closeModal = () => {
    setIsAddModalOpen(false);
    setEditingCustomer(null);
    setNewCustomer({ name: '', phone: '', balance: '', date: toDateTimeLocalValue() });
  };

  const openEditModal = (customer: Customer) => {
    setEditingCustomer(customer);
    setNewCustomer({
      name: customer.name,
      phone: customer.phone,
      balance: customer.balance,
      date: toDateTimeLocalValue(customer.date || customer.createdAt)
    });
    setIsAddModalOpen(true);
  };

  const [customerToDelete, setCustomerToDelete] = useState<Customer | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDelete = (customer: Customer) => {
    setCustomerToDelete(customer);
  };

  const handleConfirmDelete = async () => {
    if (!customerToDelete) return;
    setIsDeleting(true);
    try {
      await deleteCustomer(customerToDelete.id);
      setCustomerToDelete(null);
    } catch (err: any) {
      console.error(err);
      alert('حدث خطأ أثناء حذف العميل: ' + (err?.message || String(err)));
    } finally {
      setIsDeleting(false);
    }
  };

  const handlePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingPayment) return;
    const numericAmount = Number(paymentAmount);
    if (!paymentCustomer || !Number.isFinite(numericAmount) || numericAmount <= 0) return;

    setIsSubmittingPayment(true);
    try {
      const createdId = await recordCustomerPayment(paymentCustomer.id, numericAmount, fromDateTimeLocalValue(paymentDate));
      setPaymentCustomer(null);
      setPaymentAmount('');
      setPaymentDate(toDateTimeLocalValue());
      if (createdId) {
        setPrintingVoucherId(createdId);
      }
    } catch (err: any) {
      console.error(err);
      alert('حدث خطأ أثناء تسجيل السداد: ' + (err?.message || String(err)));
    } finally {
      setIsSubmittingPayment(false);
    }
  };

  const downloadVoucherAsImage = async () => {
    if (!voucherPrintRef.current || !printingVoucher) return;
    try {
      setIsExportingVoucher(true);
      const card = (voucherPrintRef.current.querySelector('#invoice-card') as HTMLElement) || (voucherPrintRef.current.firstElementChild as HTMLElement) || voucherPrintRef.current;
      const canvas = await captureElementToCanvas(card, 850, false);
      const blob = await canvasToBlobAsync(canvas, 'image/png');
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = `سند_قبض_${printingVoucher.invoiceNumber}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
    } catch (err) {
      console.error(err);
      alert('حدث خطأ أثناء تحميل سند القبض كصورة');
    } finally {
      setIsExportingVoucher(false);
    }
  };

  const downloadVoucherAsPdf = async () => {
    if (!voucherPrintRef.current || !printingVoucher) return;
    try {
      setIsExportingVoucher(true);
      const card = (voucherPrintRef.current.querySelector('#invoice-card') as HTMLElement) || (voucherPrintRef.current.firstElementChild as HTMLElement) || voucherPrintRef.current;
      const canvas = await captureElementToCanvas(card, 850, true);
      const pdf = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4',
        compress: true
      });
      const pdfWidth = pdf.internal.pageSize.getWidth();
      const imgData = canvas.toDataURL('image/jpeg', 0.92);
      const imgHeight = (canvas.height * pdfWidth) / canvas.width;
      pdf.addImage(imgData, 'JPEG', 0, 0, pdfWidth, imgHeight, undefined, 'FAST');
      pdf.save(`سند_قبض_${printingVoucher.invoiceNumber}.pdf`);
    } catch (err) {
      console.error(err);
      alert('حدث خطأ أثناء تحميل سند القبض كملف PDF');
    } finally {
      setIsExportingVoucher(false);
    }
  };

  const getCustomerTransactions = (customerId: string) => {
    return invoices.filter(inv => inv.customerId === customerId && !inv.isQuote);
  };

  const ledgerEntries = useMemo(() => {
    if (!selectedCustomer) return [];

    const transactions = [...getCustomerTransactions(selectedCustomer.id)].sort((a, b) => {
      const diff = parseFlexibleTimestamp(a.date) - parseFlexibleTimestamp(b.date);
      if (diff !== 0) return diff;
      return parseFlexibleTimestamp(a.createdAt) - parseFlexibleTimestamp(b.createdAt);
    });

    const netChange = roundMoney(
      transactions.reduce((acc, inv) => acc + ((Number(inv.total) || 0) - (Number(inv.paid) || 0)), 0)
    );
    const initialBalance = roundMoney((selectedCustomer.balance || 0) - netChange);

    let currentBalance = initialBalance;
    const entries = [];

    if (Math.abs(initialBalance) > 0.005 || transactions.length === 0) {
      entries.push({
        id: 'initial',
        date: formatArabicDateTime(selectedCustomer.date || selectedCustomer.createdAt),
        description: 'رصيد مرحل (افتتاحي)',
        debit: initialBalance > 0 ? initialBalance : 0,
        credit: initialBalance < 0 ? Math.abs(initialBalance) : 0,
        balance: currentBalance,
        isInitial: true
      });
    }

    transactions.forEach(inv => {
      const isPayment = inv.items.length === 0 && (Number(inv.total) || 0) === 0;
      const debit = roundMoney(Number(inv.total) || 0);
      const credit = roundMoney(Number(inv.paid) || 0);
      
      currentBalance = roundMoney(currentBalance + (debit - credit));

      let invoiceDetails = '';
      if (!isPayment && inv.items.length > 0) {
        const itemNames = inv.items.map(item => {
          const inventoryItem = inventory.find(i => i.id === item.itemId);
          return inventoryItem ? `${inventoryItem.name} (${item.quantity})` : `صنف محذوف (${item.quantity})`;
        });
        invoiceDetails = ` - أصناف: ${itemNames.join('، ')}`;
      }

      entries.push({
        id: inv.id,
        date: formatArabicDateTime(inv.date),
        description: isPayment ? `دفعة نقدية مسددة (سند قبض #${inv.invoiceNumber})` : `فاتورة مبيعات SA-${inv.invoiceNumber}${invoiceDetails}`,
        debit: debit,
        credit: credit,
        balance: currentBalance,
        isInitial: false,
        isPayment
      });
    });

    return entries;
  }, [selectedCustomer, invoices, inventory]);

  const handlePrintStatement = () => {
    window.print();
  };

  const handleShareWhatsApp = async () => {
    let waWindow = (window as any)._waWindow;
    (window as any)._waWindow = null;
    
    if (!selectedCustomer) {
      if (waWindow) waWindow.close();
      return;
    }
    
    // Check if phone number is available
    if (!selectedCustomer.phone) {
      if (waWindow) waWindow.close();
      alert("العميل ليس لديه رقم هاتف مسجل للمراسلة عبر واتساب.");
      return;
    }

    // 1. Open popup immediately to preserve user gesture
    if (!waWindow) {
        waWindow = window.open('about:blank', '_blank');
        if (waWindow) {
          waWindow.document.write('<html dir="rtl"><body style="font-family: system-ui; text-align: center; padding-top: 50px;"><h3>جاري تجهيز كشف الحساب كصورة لفتح واتساب...</h3><p>برجاء الانتظار لثواني معدودة</p></body></html>');
        }
    }

    try {
      setIsGeneratingImage(true);
      const element = document.getElementById('statement-printable-area');
      if (!element) {
        if (waWindow) waWindow.close();
        setIsGeneratingImage(false);
        return;
      }
      
      // Temporarily change styles to capture the full scrolling content
      const originalOverflow = element.style.overflow;
      const originalHeight = element.style.height;
      const originalMaxHeight = element.style.maxHeight;
      const parent = element.closest('.max-h-\\[90vh\\]') as HTMLElement;
      
      let parentOriginalMaxHeight = '';
      let parentOriginalOverflow = '';

      if (parent) {
        parentOriginalMaxHeight = parent.style.maxHeight;
        parentOriginalOverflow = parent.style.overflow;
        parent.style.maxHeight = 'none';
        parent.style.overflow = 'visible';
      }

      if (parent) {
        parent.style.maxHeight = parentOriginalMaxHeight;
        parent.style.overflow = parentOriginalOverflow;
      }

      const canvas = await captureElementToCanvas(element);
      
      canvas.toBlob(async (blob) => {
        if (!blob) {
          if (waWindow) waWindow.close();
          setIsGeneratingImage(false);
          return;
        }
        
        try {
          const textMsg = `مرحباً بك،\nمرفق كشف حساب تفصيلي خاص بك.`;
          
          const phone = formatWhatsAppPhone(selectedCustomer.phone);

          const waUrl = `https://wa.me/${phone}?text=${encodeURIComponent(textMsg)}`;

          // Try clipboard first
          let copied = false;
          if (navigator.clipboard) {
            try {
              await navigator.clipboard.write([
                new ClipboardItem({ 'image/png': blob })
              ]);
              copied = true;
            } catch (err) {
              console.log('Clipboard write failed, falling back to download');
            }
          }

          // Always download fallback
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `كشف_حساب_${selectedCustomer.name}.png`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          setTimeout(() => URL.revokeObjectURL(url), 100);
          
          if (waWindow) {
            waWindow.location.href = waUrl;
          } else {
            window.open(waUrl, '_blank');
          }

          // Alert after everything is triggered
          if (copied) {
              alert('تم نسخ صورة الكشف وتحميلها\n\n- سيتم فتح الواتساب الآن.\n- يمكنك عمل "لصق" (Paste) لإرسال الصورة للعميل مباشرةً.');
          } else {
              alert('تم تحميل صورة الكشف\n\n- سيتم فتح الواتساب الآن.\n- يمكنك إرفاق الصورة المحملة داخل المحادثة للعميل.');
          }
          
        } catch (error) {
          console.error("Error sharing:", error);
          if (waWindow) waWindow.close();
        } finally {
          setIsGeneratingImage(false);
        }
      }, 'image/png');
    } catch (err) {
      console.error(err);
      if (waWindow) waWindow.close();
      setIsGeneratingImage(false);
    }
  };

  if (printingVoucher) {
    return (
      <div className="fixed inset-0 !m-0 z-[100] w-screen h-screen overflow-y-auto print:bg-transparent print:backdrop-blur-none print:p-0 bg-[#F5F8FF] dark:bg-[#090712] print:static print:w-auto print:h-auto print:overflow-visible print:block transition-colors">
        <div className="p-3 sm:p-4 flex flex-wrap sm:flex-nowrap gap-2 sm:gap-3 justify-center items-center border-b border-[#E1EAF8] dark:border-[#25203B] print:hidden bg-white dark:bg-[#110E1E] shadow-sm sticky top-0 z-10">
          <button
            onClick={() => {
              setTimeout(() => window.print(), 100);
            }}
            className="px-4 sm:px-5 py-2.5 bg-[#5496FA] text-white rounded-xl text-sm font-bold hover:bg-[#3B82F6] flex items-center gap-2 cursor-pointer shadow-sm shadow-[#5496FA]/25 transition-colors whitespace-nowrap"
          >
            <Printer className="w-4 h-4 sm:w-5 sm:h-5" />
            طباعة سند القبض
          </button>
          <button
            onClick={downloadVoucherAsImage}
            disabled={isExportingVoucher}
            className="px-4 sm:px-5 py-2.5 bg-[#0F9D6E] text-white rounded-xl text-sm font-bold hover:bg-[#0D855C] flex items-center gap-2 cursor-pointer shadow-sm disabled:opacity-75 disabled:cursor-wait transition-colors whitespace-nowrap"
          >
            {isExportingVoucher ? <Loader2 className="w-4 h-4 sm:w-5 sm:h-5 animate-spin" /> : <Download className="w-4 h-4 sm:w-5 sm:h-5" />}
            {isExportingVoucher ? 'جاري المعالجة...' : 'تحميل كصورة'}
          </button>
          <button
            onClick={downloadVoucherAsPdf}
            disabled={isExportingVoucher}
            className="px-4 sm:px-5 py-2.5 bg-[#EF4444] text-white rounded-xl text-sm font-bold hover:bg-[#DC2626] flex items-center gap-2 cursor-pointer shadow-sm disabled:opacity-75 disabled:cursor-wait transition-colors whitespace-nowrap"
          >
            {isExportingVoucher ? <Loader2 className="w-4 h-4 sm:w-5 sm:h-5 animate-spin" /> : <FileText className="w-4 h-4 sm:w-5 sm:h-5" />}
            {isExportingVoucher ? 'جاري المعالجة...' : 'تحميل PDF'}
          </button>
          <button
            onClick={() => setPrintingVoucherId(null)}
            className="px-4 sm:px-5 py-2.5 bg-[#F5F8FF] dark:bg-[#181429] text-[#0A041A] dark:text-[#F4F7FF] border border-[#E1EAF8] dark:border-[#2E284A] rounded-xl text-sm font-bold hover:bg-[#EEF4FE] dark:hover:bg-[#25203B] cursor-pointer transition-colors whitespace-nowrap"
          >
            عودة
          </button>
        </div>
        <div className="p-2 sm:p-8 flex justify-start sm:justify-center overflow-x-auto print:p-0 print:overflow-visible" ref={voucherPrintRef}>
          <InvoicePrint
            invoice={printingVoucher}
            customer={printingVoucherCustomer}
            inventory={inventory}
            profile={businessProfile}
            allInvoices={invoices}
          />
        </div>
      </div>
    );
  }

  return (
    <>
    <div className={`space-y-6 ${selectedCustomer ? 'print:hidden' : ''}`}>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-extrabold text-[#0A041A] dark:text-[#F4F7FF] tracking-tight">حسابات العملاء</h2>
          <p className="mt-1 text-sm text-[#47516B] dark:text-[#A1ABCA]">إدارة بيانات العملاء والتفاصيل المالية وسجل المعاملات</p>
        </div>
        <button 
          onClick={() => {
            setEditingCustomer(null);
            setNewCustomer({ name: '', phone: '', balance: '', date: toDateTimeLocalValue() });
            setIsAddModalOpen(true);
          }}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#5496FA] px-5 py-2.5 text-sm font-bold text-white transition-colors hover:bg-[#3B82F6] cursor-pointer shadow-sm shadow-[#5496FA]/25 border-none"
        >
          <Plus className="h-4 w-4" />
          إضافة عميل
        </button>
      </div>

      <div>
        <div className="bg-white dark:bg-[#110E1E] rounded-2xl border border-[#E1EAF8] dark:border-[#25203B] shadow-sm flex flex-col overflow-hidden">
          <div className="p-5 border-b border-[#E1EAF8] dark:border-[#25203B] flex flex-col sm:flex-row gap-4 justify-between items-center">
            <div className="relative w-full sm:max-w-md">
              <div className="absolute inset-y-0 right-3 flex items-center pr-1 pointer-events-none text-[#78839E] dark:text-[#7781A3]">
                <Search className="h-4 w-4" aria-hidden="true" />
              </div>
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="block w-full bg-[#F5F8FF] dark:bg-[#181429] border border-[#D4E1F5] dark:border-[#2E284A] text-[#0A041A] dark:text-[#F4F7FF] placeholder:text-[#78839E] dark:placeholder:text-[#7781A3] rounded-xl pr-10 pl-4 py-2.5 text-sm focus:ring-2 focus:ring-[#5496FA]/25 focus:border-[#5496FA] focus:outline-none"
                placeholder="بحث بالرقم المسلسل للاستعلام، الاسم، أو الهاتف..."
              />
            </div>
          </div>
          
          {/* Mobile View: Customer Cards */}
          <div className="block md:hidden px-3 py-3 space-y-3">
            {filteredCustomers.length === 0 ? (
              <div className="text-center py-8 text-[#78839E] dark:text-[#A1ABCA]">
                لا يوجد عملاء مطابقين للبحث
              </div>
            ) : (
              filteredCustomers.map((customer) => (
                <div 
                  key={customer.id} 
                  className="bg-[#F5F8FF] dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#25203B] rounded-xl p-3.5 space-y-3"
                >
                  <div className="flex justify-between items-start gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="w-10 h-10 rounded-xl bg-[#EEF4FE] dark:bg-[#110E1E] border border-[#D4E1F5] dark:border-[#2E284A] flex items-center justify-center text-[#2E74E8] dark:text-[#5496FA] shrink-0 font-bold">
                        <User className="w-5 h-5" />
                      </div>
                      <div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <h4 className="font-bold text-[#0A041A] dark:text-[#F4F7FF] text-base leading-tight">
                            {customer.name}
                          </h4>
                          {customer.serialNumber && (
                            <span className="font-mono text-[10px] font-bold text-[#47516B] dark:text-[#A1ABCA] bg-white dark:bg-[#110E1E] px-1.5 py-0.5 rounded border border-[#E1EAF8] dark:border-[#2E284A] tabular-nums">
                              #{customer.serialNumber}
                            </span>
                          )}
                        </div>
                        {customer.phone && (
                          <div className="flex items-center gap-2 mt-1">
                            <a 
                              href={`tel:${customer.phone}`} 
                              className="text-xs font-mono font-medium text-[#2E74E8] dark:text-[#5496FA] hover:underline tabular-nums"
                              dir="ltr"
                            >
                              {customer.phone}
                            </a>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="text-left">
                      <span className="block text-[10px] text-[#78839E] dark:text-[#A1ABCA] font-medium">الرصيد المالي</span>
                      <span className={`font-extrabold text-base font-mono tabular-nums ${customer.balance > 0 ? 'text-[#DC2626] dark:text-red-400' : customer.balance < 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-[#47516B] dark:text-[#A1ABCA]'}`}>
                        {customer.balance.toLocaleString()} <span className="text-[11px] font-normal">ج.م</span>
                      </span>
                    </div>
                  </div>

                  {/* Actions Bar */}
                  <div className="flex items-center justify-between pt-2 border-t border-[#E1EAF8] dark:border-[#25203B] flex-wrap gap-2">
                    <div className="flex items-center gap-1.5">
                      <button 
                        onClick={() => setSelectedCustomer(customer)}
                        className="px-3 py-1.5 bg-[#EEF4FE] dark:bg-[#110E1E] text-[#2E74E8] dark:text-[#5496FA] rounded-lg font-bold text-xs hover:bg-[#5496FA] hover:text-white transition-colors border border-[#D4E1F5] dark:border-[#2E284A] flex items-center gap-1 cursor-pointer"
                      >
                        <History className="w-3.5 h-3.5" />
                        <span>كشف الحساب</span>
                      </button>

                      {customer.phone && (
                        <a
                          href={`https://wa.me/${formatWhatsAppPhone(customer.phone)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-1.5 bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-400 rounded-lg hover:bg-emerald-500/20 transition-colors cursor-pointer flex items-center justify-center"
                          title="مراسلة عبر واتساب"
                        >
                          <MessageCircle className="w-4 h-4" />
                        </a>
                      )}

                      {customer.balance > 0 && (
                        <button 
                          onClick={() => {
                            setPaymentCustomer(customer);
                            setPaymentAmount(customer.balance);
                            setPaymentDate(toDateTimeLocalValue());
                          }}
                          className="px-2.5 py-1.5 bg-[#FAB55A]/20 text-[#0A041A] dark:text-[#FAB55A] border border-[#FAB55A]/40 rounded-lg font-bold text-xs hover:bg-[#FAB55A]/30 transition-colors flex items-center gap-1 cursor-pointer"
                        >
                          <Banknote className="w-3.5 h-3.5" />
                          <span>سداد</span>
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 mr-auto">
                      <button 
                        onClick={() => openEditModal(customer)}
                        className="p-1.5 bg-white dark:bg-[#110E1E] border border-[#E1EAF8] dark:border-[#2E284A] text-[#47516B] dark:text-[#A1ABCA] rounded-lg hover:bg-[#EEF4FE] hover:text-[#2E74E8] dark:hover:text-[#5496FA] transition-colors cursor-pointer"
                        title="تعديل"
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button 
                        onClick={() => handleDelete(customer)}
                        className="p-1.5 bg-red-500/10 border border-red-500/20 text-[#DC2626] dark:text-red-400 rounded-lg hover:bg-red-500/20 transition-colors cursor-pointer"
                        title="حذف"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Desktop View: Full Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-right">
              <thead className="bg-[#EEF4FE]/70 dark:bg-[#181429] text-xs font-bold text-[#47516B] dark:text-[#A1ABCA] uppercase tracking-wider border-b border-[#E1EAF8] dark:border-[#25203B]">
                <tr>
                  <th className="px-6 py-4">رقم العميل</th>
                  <th className="px-6 py-4">اسم العميل</th>
                  <th className="px-6 py-4">رقم الهاتف</th>
                  <th className="px-6 py-4">الرصيد المالي الحالي (ج.م)</th>
                  <th className="px-6 py-4 text-center">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E1EAF8] dark:divide-[#25203B] text-sm">
                {filteredCustomers.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-6 py-8 text-center text-[#78839E] dark:text-[#A1ABCA]">
                      لا يوجد عملاء مطابقين للبحث
                    </td>
                  </tr>
                ) : (
                  filteredCustomers.map((customer) => (
                    <tr 
                      key={customer.id} 
                      className="hover:bg-[#F5F8FF]/70 dark:hover:bg-[#181429]/70 transition-colors"
                    >
                      <td className="px-6 py-4 font-mono text-xs font-bold text-[#47516B] dark:text-[#A1ABCA] tabular-nums">{customer.serialNumber}</td>
                      <td className="px-6 py-4 font-bold text-[#0A041A] dark:text-[#F4F7FF]">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-xl bg-[#EEF4FE] dark:bg-[#181429] border border-[#D4E1F5] dark:border-[#2E284A] flex items-center justify-center text-[#2E74E8] dark:text-[#5496FA] overflow-hidden">
                            <User className="w-4 h-4" />
                          </div>
                          {customer.name}
                        </div>
                      </td>
                      <td className="px-6 py-4 font-mono text-[#47516B] dark:text-[#A1ABCA] tabular-nums">{customer.phone}</td>
                      <td className="px-6 py-4 font-extrabold tabular-nums" dir="ltr">
                        <span className={customer.balance > 0 ? 'text-[#DC2626] dark:text-red-400' : customer.balance < 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-[#47516B] dark:text-[#A1ABCA]'}>
                          {customer.balance.toLocaleString()}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-center">
                        <div className="flex items-center justify-center gap-2">
                          <button 
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedCustomer(customer);
                            }}
                            className="inline-flex items-center justify-center gap-2 px-3 py-2 bg-[#F5F8FF] dark:bg-[#181429] text-[#0A041A] dark:text-[#F4F7FF] border border-[#E1EAF8] dark:border-[#2E284A] rounded-lg font-bold text-xs hover:bg-[#EEF4FE] dark:hover:bg-[#201B36] transition-colors cursor-pointer"
                          >
                            <History className="w-4 h-4 text-[#2E74E8] dark:text-[#5496FA]" />
                            السجل
                          </button>
                          {customer.phone && (
                            <a
                              href={`https://wa.me/${formatWhatsAppPhone(customer.phone)}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center justify-center w-8 h-8 bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-400 rounded-lg hover:bg-emerald-500/20 transition-colors cursor-pointer"
                              title="مراسلة عبر واتساب"
                            >
                              <MessageCircle className="w-4 h-4" />
                            </a>
                          )}
                          {customer.balance > 0 && (
                            <button 
                              onClick={(e) => {
                                e.stopPropagation();
                                setPaymentCustomer(customer);
                                setPaymentAmount(customer.balance);
                                setPaymentDate(toDateTimeLocalValue());
                              }}
                              className="inline-flex items-center justify-center gap-2 px-3 py-2 bg-[#EEF4FE] dark:bg-[#181429] text-[#2E74E8] dark:text-[#5496FA] border border-[#D4E1F5] dark:border-[#2E284A] rounded-lg font-bold text-xs hover:bg-[#5496FA] hover:text-white transition-colors cursor-pointer"
                            >
                              <Banknote className="w-4 h-4" />
                              سداد 
                            </button>
                          )}
                          <button 
                            onClick={(e) => {
                              e.stopPropagation();
                              openEditModal(customer);
                            }}
                            className="inline-flex items-center justify-center w-8 h-8 bg-white dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#2E284A] text-[#47516B] dark:text-[#A1ABCA] rounded-lg hover:bg-[#EEF4FE] hover:text-[#2E74E8] dark:hover:text-[#5496FA] transition-colors cursor-pointer"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button 
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDelete(customer);
                            }}
                            className="inline-flex items-center justify-center w-8 h-8 bg-white dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#2E284A] text-[#47516B] dark:text-[#A1ABCA] rounded-lg hover:bg-red-500/10 hover:text-[#DC2626] dark:hover:text-red-400 hover:border-red-500/20 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>

      {/* Customer Record Modal */}
      {selectedCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0A041A]/70 backdrop-blur-sm p-2 sm:p-4 print:p-0 print:bg-transparent print:backdrop-blur-none print:items-start print:block print:static print:inset-auto">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl overflow-hidden flex flex-col max-h-[92vh] print:max-h-none print:max-w-none print:w-full print:mx-0 print:h-auto print:shadow-none print:rounded-none border border-[#E1EAF8] print:border-none print:overflow-visible">
            <div className="px-4 sm:px-6 py-3.5 border-b border-[#E1EAF8] dark:border-[#25203B] flex flex-wrap gap-2 justify-between items-center bg-[#F5F8FF] dark:bg-[#181429] print:hidden">
              <h3 className="font-extrabold text-base sm:text-lg text-[#0A041A] dark:text-[#F4F7FF] flex items-center gap-2">
                <History className="w-5 h-5 text-[#2E74E8] dark:text-[#5496FA]" />
                كشف حساب عميل
              </h3>
              <div className="flex items-center gap-2">
                 <button 
                   onClick={handleShareWhatsApp} 
                   disabled={isGeneratingImage || !selectedCustomer.phone}
                   className="inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2 bg-[#0F9D6E] text-white rounded-xl font-bold text-xs hover:bg-[#0D855C] transition-colors border-none cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-sm"
                 >
                    {isGeneratingImage ? <Loader2 className="w-4 h-4 animate-spin" /> : <Share2 className="w-4 h-4" />}
                    <span>مشاركة واتساب</span>
                 </button>
                 <button onClick={handlePrintStatement} className="inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2 bg-[#5496FA] text-white rounded-xl font-bold text-xs hover:bg-[#3B82F6] transition-colors border-none cursor-pointer shadow-sm">
                    <Printer className="w-4 h-4" />
                    <span>طباعة</span>
                 </button>
                 <button onClick={() => setSelectedCustomer(null)} className="text-[#78839E] hover:text-[#DC2626] transition-colors cursor-pointer bg-transparent border-none p-1">
                   <X className="w-6 h-6" />
                 </button>
              </div>
            </div>
            
            {/* Printable Statement Body - Always crisp white for clean print & WhatsApp canvas capture */}
            <div id="statement-printable-area" className="p-4 sm:p-6 overflow-y-auto space-y-6 print:overflow-visible print:p-2 bg-white text-[#0A041A]">
              <div className="mb-4 pt-2 border-b-2 border-[#E1EAF8] pb-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3.5">
                    <div
                      className="w-12 h-12 p-1 bg-white rounded-xl overflow-hidden flex items-center justify-center flex-shrink-0 shadow-sm border border-[#E1EAF8]"
                      style={{ width: '48px', height: '48px', minWidth: '48px', minHeight: '48px', padding: '4px', boxSizing: 'border-box' }}
                    >
                      <img
                        src={businessProfile?.logo || '/logo.png'}
                        alt="Logo"
                        width="40"
                        height="40"
                        style={{ width: '40px', height: '40px', maxWidth: '40px', maxHeight: '40px', objectFit: 'contain', display: 'block' }}
                        className="w-[40px] h-[40px] object-contain"
                      />
                    </div>
                    <div>
                      <h1 className="text-xl sm:text-2xl font-bold text-[#0A041A]">{businessProfile?.name || 'اسم الشركة'}</h1>
                      <p className="text-xs sm:text-sm font-bold text-[#47516B] mt-0.5 tabular-nums" dir="ltr">{businessProfile?.phone || 'رقم التليفون'}</p>
                    </div>
                  </div>
                  <div className="text-left">
                    <h2 className="text-xl sm:text-2xl font-bold text-[#0A041A] mb-1">كشف حساب عميل</h2>
                    <div className="text-xs sm:text-sm font-bold text-[#47516B] tabular-nums">
                      <span>تاريخ التقرير: {new Date().toLocaleDateString('ar-EG')}</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row justify-between items-stretch sm:items-center bg-[#F5F8FF] p-4 rounded-xl border border-[#E1EAF8] gap-4 print:bg-transparent print:border-none print:p-0 print:items-end print:mb-6">
                <div className="flex items-center gap-3 text-right print:gap-2">
                  <div className="w-12 h-12 rounded-full bg-white flex items-center justify-center text-[#2E74E8] dark:text-[#5496FA] shadow-sm print:hidden flex-shrink-0 min-w-[48px]" dir="ltr">
                    <User className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="font-bold text-[#0A041A] text-base sm:text-lg print:text-xl">اسم العميل: {selectedCustomer.name || 'عميل'}</h3>
                    <p className="text-xs sm:text-sm text-[#47516B] font-mono mt-0.5 print:text-[#0A041A] tabular-nums">
                      رقم الهاتف: {selectedCustomer.phone ? selectedCustomer.phone : 'غير مسجل'}
                    </p>
                  </div>
                </div>
                <div className="text-left bg-white px-5 py-3 rounded-xl shadow-sm border border-[#E1EAF8] w-full sm:w-auto print:shadow-none print:px-4">
                  <p className="text-xs text-[#47516B] font-bold mb-1 block">الرصيد المالي الحالي</p>
                  <p className={`text-2xl font-black tabular-nums ${selectedCustomer.balance > 0 ? 'text-[#DC2626]' : selectedCustomer.balance < 0 ? 'text-[#0F9D6E]' : 'text-[#0A041A]'} print:text-black font-mono`} dir="ltr">
                    {Math.abs(selectedCustomer.balance).toLocaleString()} <span className="text-xs text-[#78839E] print:text-black">ج.م</span>
                  </p>
                  <p className="text-[11px] text-[#47516B] mt-0.5 text-center font-bold print:text-black">
                    {selectedCustomer.balance > 0 ? 'مطلوب من العميل' : selectedCustomer.balance < 0 ? 'رصيد دائن للعميل' : 'حساب خالص غير مدين'}
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto print:overflow-visible w-full rounded-xl border border-[#E1EAF8] print:border-none">
                <table className="w-full text-right border-collapse min-w-[620px] print:min-w-0">
                  <thead className="bg-[#EEF4FE]">
                    <tr>
                      <th className="px-3.5 py-3 border-b border-[#E1EAF8] font-bold text-[#47516B] text-xs sm:text-sm print:text-black">التاريخ</th>
                      <th className="px-3.5 py-3 border-b border-[#E1EAF8] font-bold text-[#47516B] text-xs sm:text-sm print:text-black w-2/5">البيان</th>
                      <th className="px-3.5 py-3 border-b border-[#E1EAF8] font-bold text-[#47516B] text-xs sm:text-sm text-center print:text-black">مدين (للمحل)</th>
                      <th className="px-3.5 py-3 border-b border-[#E1EAF8] font-bold text-[#47516B] text-xs sm:text-sm text-center print:text-black">دائن (للعميل)</th>
                      <th className="px-3.5 py-3 border-b border-[#E1EAF8] font-bold text-[#47516B] text-xs sm:text-sm text-center print:text-black">الرصيد (ج.م)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E1EAF8]">
                    {ledgerEntries.length > 0 ? (
                      ledgerEntries.map((row: any, idx) => (
                        <tr key={`${row.id}-${idx}`} className={row.isInitial ? 'bg-[#F5F8FF] print:bg-gray-100' : 'hover:bg-[#F5F8FF]/60 transition-colors'}>
                          <td className="px-3.5 py-3 text-xs sm:text-sm text-[#47516B] font-mono whitespace-nowrap print:text-black tabular-nums">{row.date}</td>
                          <td className="px-3.5 py-3 text-xs sm:text-sm text-[#0A041A] font-bold print:text-black">
                            <div className="flex items-center justify-between gap-2">
                              <span>{row.description}</span>
                              {row.isPayment && (
                                <button
                                  type="button"
                                  onClick={() => setPrintingVoucherId(row.id)}
                                  className="print:hidden inline-flex items-center gap-1 px-2.5 py-1 bg-[#EEF4FE] hover:bg-[#5496FA] text-[#2E74E8] hover:text-white border border-[#D4E1F5] rounded-lg text-[11px] font-bold transition-colors cursor-pointer shrink-0"
                                  title="معاينة وطباعة سند القبض"
                                >
                                  <Printer className="w-3 h-3" />
                                  <span>عرض السند</span>
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="px-3.5 py-3 text-xs sm:text-sm text-center text-[#DC2626] font-bold print:text-black font-mono tabular-nums" dir="ltr">
                            {row.debit > 0 ? row.debit.toLocaleString() : '-'}
                          </td>
                          <td className="px-3.5 py-3 text-xs sm:text-sm text-center text-[#0F9D6E] font-bold print:text-black font-mono tabular-nums" dir="ltr">
                            {row.credit > 0 ? row.credit.toLocaleString() : '-'}
                          </td>
                          <td className="px-3.5 py-3 text-xs sm:text-sm text-center font-bold print:text-black font-mono tabular-nums" dir="ltr">
                            <span className={row.balance > 0 ? 'text-[#DC2626] print:text-black' : row.balance < 0 ? 'text-[#0F9D6E] print:text-black' : 'text-[#47516B] print:text-black'}>
                              {Math.abs(row.balance).toLocaleString()} {row.balance > 0 ? 'مدين' : row.balance < 0 ? 'دائن' : ''}
                            </span>
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={5} className="px-3.5 py-8 text-center text-[#78839E] font-bold print:text-black">لا توجد حركات مسجلة للعميل</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
            
            <div className="p-4 border-t border-[#E1EAF8] dark:border-[#25203B] bg-[#F5F8FF] dark:bg-[#181429] flex justify-end print:hidden">
               <button onClick={() => setSelectedCustomer(null)} className="px-6 py-2 bg-white dark:bg-[#110E1E] border border-[#E1EAF8] dark:border-[#2E284A] text-[#0A041A] dark:text-[#F4F7FF] rounded-xl font-bold hover:bg-[#EEF4FE] dark:hover:bg-[#201B36] transition-colors cursor-pointer text-sm shadow-xs">
                 إغلاق النافذة
               </button>
            </div>
          </div>
        </div>
      )}

      {/* Payment Modal */}
      {paymentCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0A041A]/65 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-[#110E1E] border border-[#E1EAF8] dark:border-[#25203B] rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden flex flex-col">
            <div className="px-5 py-4 border-b border-[#E1EAF8] dark:border-[#25203B] flex justify-between items-center bg-[#F5F8FF] dark:bg-[#181429]">
              <h3 className="font-extrabold text-lg text-[#0A041A] dark:text-[#F4F7FF] flex items-center gap-2">
                <Banknote className="w-5 h-5 text-[#2E74E8] dark:text-[#5496FA]" />
                سداد دفعة من الحساب
              </h3>
              <button onClick={() => setPaymentCustomer(null)} className="text-[#78839E] hover:text-[#DC2626] transition-colors cursor-pointer border-none bg-transparent">
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <form onSubmit={handlePayment} className="p-5 space-y-4">
              <div className="bg-[#EEF4FE] dark:bg-[#181429] p-3.5 rounded-xl border border-[#D4E1F5] dark:border-[#2E284A]">
                <p className="text-xs text-[#2E74E8] dark:text-[#5496FA] font-bold mb-1">العميل: {paymentCustomer.name}</p>
                <p className="text-sm text-[#0A041A] dark:text-[#F4F7FF] font-bold tabular-nums">الرصيد المستحق: <span className="text-xl inline-block mr-1">{paymentCustomer.balance.toLocaleString()}</span> ج.م</p>
              </div>

              <div className="space-y-1.5 mt-4">
                <label className="text-sm font-bold text-[#47516B] dark:text-[#A1ABCA]">المبلغ المسدد (ج.م)</label>
                <div className="relative">
                  <input 
                    required 
                    type="number" 
                    min="0.01"
                    step="any"
                    max={paymentCustomer.balance}
                    value={paymentAmount} 
                    onChange={e => setPaymentAmount(e.target.value === '' ? '' : Number(e.target.value))} 
                    className="w-full border border-[#D4E1F5] dark:border-[#2E284A] bg-white dark:bg-[#181429] text-[#0A041A] dark:text-[#F4F7FF] rounded-xl px-4 py-3 text-lg font-bold flex-1 text-left focus:ring-2 focus:ring-[#5496FA]/25 focus:border-[#5496FA] focus:outline-none tabular-nums" 
                    dir="ltr"
                  />
                  <span className="absolute right-4 top-1/2 -translate-y-1/2 text-[#78839E] font-bold pointer-events-none">ج.م</span>
                </div>
              </div>

              <DateTimeField
                label="تاريخ ووقت السداد"
                value={paymentDate}
                onChange={setPaymentDate}
                required
              />

              <div className="pt-4 flex justify-end gap-3 mt-2">
                <button type="button" disabled={isSubmittingPayment} onClick={() => setPaymentCustomer(null)} className="px-4 py-2.5 text-sm font-bold text-[#47516B] dark:text-[#A1ABCA] bg-[#F5F8FF] dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#2E284A] rounded-xl hover:bg-[#EEF4FE] dark:hover:bg-[#201B36] cursor-pointer disabled:opacity-60">
                  إلغاء
                </button>
                <button type="submit" disabled={isSubmittingPayment} className="px-6 py-2.5 text-sm font-bold text-white bg-[#5496FA] rounded-xl hover:bg-[#3B82F6] cursor-pointer shadow-sm shadow-[#5496FA]/25 disabled:opacity-60 disabled:cursor-wait">
                  {isSubmittingPayment ? 'جاري التسجيل...' : 'تأكيد السداد'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0A041A]/65 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-[#110E1E] border border-[#E1EAF8] dark:border-[#25203B] rounded-2xl shadow-2xl w-full max-w-md overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-6 py-4 border-b border-[#E1EAF8] dark:border-[#25203B] bg-[#F5F8FF] dark:bg-[#181429] flex justify-between items-center">
              <h3 className="text-lg font-extrabold text-[#0A041A] dark:text-[#F4F7FF]">{editingCustomer ? 'تعديل بيانات العميل' : 'تسجيل عميل جديد'}</h3>
              <button 
                onClick={closeModal}
                className="text-[#78839E] hover:text-[#DC2626] transition-colors cursor-pointer bg-transparent border-none"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <form onSubmit={handleAddCustomer} className="p-6 overflow-y-auto space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#47516B] dark:text-[#A1ABCA]">اسم العميل</label>
                <input required type="text" value={newCustomer.name} onChange={e => setNewCustomer({...newCustomer, name: e.target.value})} className="w-full border border-[#D4E1F5] dark:border-[#2E284A] bg-white dark:bg-[#181429] text-[#0A041A] dark:text-[#F4F7FF] rounded-xl px-3.5 py-2.5 text-sm focus:ring-2 focus:ring-[#5496FA]/25 focus:border-[#5496FA] focus:outline-none" />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#47516B] dark:text-[#A1ABCA]">رقم الهاتف (اختياري)</label>
                <input type="tel" value={newCustomer.phone} onChange={e => setNewCustomer({...newCustomer, phone: e.target.value})} className="w-full border border-[#D4E1F5] dark:border-[#2E284A] bg-white dark:bg-[#181429] text-[#0A041A] dark:text-[#F4F7FF] rounded-xl px-3.5 py-2.5 text-sm focus:ring-2 focus:ring-[#5496FA]/25 focus:border-[#5496FA] focus:outline-none tabular-nums" dir="ltr" />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#47516B] dark:text-[#A1ABCA]">
                  {editingCustomer ? 'الرصيد المالي الحالي (ج.م)' : 'الرصيد الافتتاحي (ج.م)'}
                </label>
                <input 
                  type="number" 
                  step="any"
                  placeholder="0"
                  value={newCustomer.balance} 
                  onChange={e => setNewCustomer({...newCustomer, balance: e.target.value === '' ? '' : Number(e.target.value)})} 
                  className="w-full border border-[#D4E1F5] dark:border-[#2E284A] bg-white dark:bg-[#181429] text-[#0A041A] dark:text-[#F4F7FF] rounded-xl px-3.5 py-2.5 text-sm focus:ring-2 focus:ring-[#5496FA]/25 focus:border-[#5496FA] focus:outline-none tabular-nums" 
                />
                <p className="text-[10px] text-[#78839E] dark:text-[#A1ABCA]">الموجب يعني أن العميل مدين (عليه فلوس)، السالب معناه دائن للورشة.</p>
              </div>

              <DateTimeField
                label="تاريخ ووقت التسجيل"
                value={newCustomer.date}
                onChange={(val) => setNewCustomer({ ...newCustomer, date: val })}
              />

              <div className="pt-4 flex justify-end gap-3 border-t border-[#E1EAF8] dark:border-[#25203B] mt-6">
                <button type="button" onClick={closeModal} className="px-4 py-2 text-sm font-bold text-[#47516B] dark:text-[#A1ABCA] bg-[#F5F8FF] dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#2E284A] rounded-xl hover:bg-[#EEF4FE] dark:hover:bg-[#201B36] cursor-pointer">
                  إلغاء
                </button>
                <button type="submit" className="px-5 py-2 text-sm font-bold text-white bg-[#5496FA] rounded-xl hover:bg-[#3B82F6] cursor-pointer shadow-sm shadow-[#5496FA]/25">
                  {editingCustomer ? 'تحديث البيانات' : 'حفظ العميل'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}



      {/* Customer Delete Confirmation Modal */}
      <ConfirmDeleteModal
        isOpen={!!customerToDelete}
        onClose={() => !isDeleting && setCustomerToDelete(null)}
        onConfirm={handleConfirmDelete}
        isDeleting={isDeleting}
        title="تأكيد حذف العميل"
        message="هل أنت متأكد من رغبتك في حذف هذا العميل وسجله نهائياً من قاعدة البيانات؟"
        itemName={customerToDelete?.name}
        itemDetails={
          customerToDelete ? (
            <div className="flex flex-col gap-1 mt-1 text-xs tabular-nums">
              <div>الهاتف: {customerToDelete.phone || 'غير مسجل'}</div>
              <div>الرصيد الحالي: {customerToDelete.balance.toLocaleString()} ج.م</div>
              {customerToDelete.serialNumber && <div>كود العميل: {customerToDelete.serialNumber}</div>}
            </div>
          ) : undefined
        }
        warningNote="تنبيه: سيؤدي الحذف إلى إزالة سجل العميل نهائياً من النظام. لن تتمكن من التراجع عن هذه الخطوة."
        confirmText="نعم، حذف العميل"
      />
    </>
  );
}
