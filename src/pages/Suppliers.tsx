import React, { useState, useMemo } from 'react';
import { Plus, Search, X, Factory, ArrowDownToLine, ShoppingCart, History, Edit2, Trash2, Banknote, Printer, Share2, Loader2, MessageCircle } from 'lucide-react';
import { useAppData, Supplier } from '@/src/context/AppDataContext';
import ProductSearchSelect from '../components/ProductSearchSelect';
import { captureElementToCanvas } from '../utils/canvasCapture';
import ConfirmDeleteModal from '../components/ConfirmDeleteModal';
import DateTimeField from '../components/DateTimeField';
import { toDateTimeLocalValue, fromDateTimeLocalValue, formatArabicDateTime, getRecordTimestamp, parseFlexibleTimestamp } from '../utils/dateTime';
import { formatWhatsAppPhone } from '../utils/whatsapp';

const roundMoney = (val: number): number => {
  const rounded = Math.round((Number(val) || 0) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
};

export default function Suppliers() {
  const { suppliers, purchases, inventory, addSupplier, updateSupplier, deleteSupplier, createPurchase, recordSupplierPayment, businessProfile, addInventoryItem } = useAppData();
  const [searchTerm, setSearchTerm] = useState('');
  
  const [isAddSupplierModalOpen, setIsAddSupplierModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [isPurchaseModalOpen, setIsPurchaseModalOpen] = useState(false);
  
  const [paymentSupplierState, setPaymentSupplier] = useState<Supplier | null>(null);
  const paymentSupplier = useMemo(
    () => (paymentSupplierState ? suppliers.find(s => s.id === paymentSupplierState.id) ?? paymentSupplierState : null),
    [suppliers, paymentSupplierState]
  );
  const [paymentAmount, setPaymentAmount] = useState<number | ''>('');
  const [paymentDate, setPaymentDate] = useState<string>(() => toDateTimeLocalValue());
  const [isSubmittingPayment, setIsSubmittingPayment] = useState(false);

  const [selectedSupplierId, setSelectedSupplierId] = useState<string>('');
  const [purchaseDate, setPurchaseDate] = useState<string>(() => toDateTimeLocalValue());
  const [purchaseItems, setPurchaseItems] = useState<{inventoryId: string; isNew: boolean; newName: string; newSellPrice: number; qty: number; cost: number;}[]>([{ inventoryId: '', isNew: false, newName: '', newSellPrice: 0, qty: 1, cost: 0 }]);
  const [paidAmount, setPaidAmount] = useState(0);
  const [isSubmittingPurchase, setIsSubmittingPurchase] = useState(false);

  const [selectedSupplierHistoryState, setSelectedSupplierHistory] = useState<Supplier | null>(null);
  const selectedSupplierHistory = useMemo(
    () => (selectedSupplierHistoryState ? suppliers.find(s => s.id === selectedSupplierHistoryState.id) ?? selectedSupplierHistoryState : null),
    [suppliers, selectedSupplierHistoryState]
  );
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);
  const [printingPurchase, setPrintingPurchase] = useState<any>(null);

  const [newSupplier, setNewSupplier] = useState<{
    name: string;
    phone: string;
    balance: number | string;
    date: string;
  }>({
    name: '', phone: '', balance: '', date: toDateTimeLocalValue()
  });

  const getSupplierPurchases = (supplierId: string) => {
    return purchases.filter(p => p.supplierId === supplierId);
  };

  const ledgerEntries = useMemo(() => {
    if (!selectedSupplierHistory) return [];

    const transactions = [...getSupplierPurchases(selectedSupplierHistory.id)].sort((a, b) => {
      const diff = parseFlexibleTimestamp(a.date) - parseFlexibleTimestamp(b.date);
      if (diff !== 0) return diff;
      return parseFlexibleTimestamp(a.createdAt) - parseFlexibleTimestamp(b.createdAt);
    });

    const netChange = roundMoney(
      transactions.reduce((acc, inv) => acc + ((inv.total || 0) - (inv.paid || 0)), 0)
    );
    const initialBalance = roundMoney((selectedSupplierHistory.balance || 0) - netChange);

    let currentBalance = initialBalance;
    const entries = [];

    if (Math.abs(initialBalance) > 0.005 || transactions.length === 0) {
      entries.push({
        id: 'initial',
        date: formatArabicDateTime(selectedSupplierHistory.date || selectedSupplierHistory.createdAt),
        description: 'رصيد مرحل (افتتاحي)',
        debit: initialBalance < 0 ? Math.abs(initialBalance) : 0, 
        credit: initialBalance > 0 ? initialBalance : 0,
        balance: currentBalance,
        isInitial: true
      });
    }

    transactions.forEach(inv => {
      const isPayment = inv.items.length === 0;
      const debit = roundMoney(inv.paid || 0); // دفعات سددناها للمورد
      const credit = roundMoney(inv.total || 0); // بضاعة وردها لنا المورد
      
      currentBalance = roundMoney(currentBalance + (credit - debit));

      let purchaseDetails = '';
      if (!isPayment && inv.items.length > 0) {
        const itemDetails = inv.items.map(item => {
          const inventoryItem = inventory.find(i => i.id === item.itemId);
          const name = inventoryItem ? inventoryItem.name : 'صنف محذوف';
          const itemPrice = item.price ?? item.unitPrice ?? 0;
          const totalItemPrice = (item.quantity * itemPrice).toLocaleString();
          return `${name} (العدد: ${item.quantity} | السعر الكلي: ${totalItemPrice} ج.م)`;
        });
        purchaseDetails = ` - أصناف: ${itemDetails.join('، ')}`;
      }

      entries.push({
        id: inv.id,
        date: formatArabicDateTime(inv.date),
        description: isPayment ? `سند صرف للمورد` : `توريد ونزول بضاعة${purchaseDetails}`,
        debit: debit,
        credit: credit,
        balance: currentBalance,
        isInitial: false,
        isPurchase: !isPayment,
        rawPurchase: inv
      });
    });

    return entries;
  }, [selectedSupplierHistory, purchases, inventory]);

  const handlePrintStatement = () => {
    window.print();
  };

  const handleShareWhatsApp = async () => {
    if (!selectedSupplierHistory) return;
    
    if (!selectedSupplierHistory.phone) {
      alert("المورد ليس لديه رقم هاتف مسجل للمراسلة عبر واتساب.");
      return;
    }

    try {
      setIsGeneratingImage(true);
      const element = document.getElementById('supplier-statement-printable-area');
      if (!element) return;
      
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

      // Restore original styles
      element.style.overflow = originalOverflow;
      element.style.height = originalHeight;
      element.style.maxHeight = originalMaxHeight;

      if (parent) {
        parent.style.maxHeight = parentOriginalMaxHeight;
        parent.style.overflow = parentOriginalOverflow;
      }

      const canvas = await captureElementToCanvas(element);
      
      canvas.toBlob(async (blob) => {
        if (!blob) {
          setIsGeneratingImage(false);
          return;
        }
        
        try {
          const file = new File([blob], `statement_${selectedSupplierHistory.name}.png`, { type: 'image/png' });
          const textMsg = `مرحباً بك،\nمرفق كشف حساب تفصيلي خاص بك.`;
          
          const phone = formatWhatsAppPhone(selectedSupplierHistory.phone);

          // 1. Try Native Mobile/Desktop Share First
          if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
            try {
              await navigator.share({
                files: [file],
                title: `كشف حساب - ${selectedSupplierHistory.name}`,
                text: textMsg
              });
              return;
            } catch (shareError: any) {
              if (shareError.name !== "AbortError") {
                console.log('Share failed', shareError);
              } else {
                return;
              }
            }
          }

          // 2. Fallback: Try to use Clipboard for Desktop Computers
          let isCopied = false;
          try {
            await navigator.clipboard.write([
              new ClipboardItem({ 'image/png': blob })
            ]);
            isCopied = true;
          } catch (clipboardError) {
            console.log('Clipboard write failed', clipboardError);
          }

          if (isCopied) {
            alert('تم نسخ صورة الكشف بنجاح!\n\n- سيتم فتح محادثة الواتساب الآن.\n- الرجاء عمل "لصق" (Paste) لإرسال الصورة مباشرةً للمورد.\n- اختصار اللصق (Ctrl+V) أو (Cmd+V).');
            window.open(`https://wa.me/${phone}?text=${encodeURIComponent(textMsg)}`, '_blank');
          } else {
            // 3. Ultimate Fallback: Download file and open WA
            alert('تم تصدير وتحميل صورة الكشف\n\n- سيتم فتح محادثة الواتساب الآن.\n- الرجاء إرفاق الصورة التي تم تحميلها للتو داخل المحادثة.');
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `كشف_حساب_مورد_${selectedSupplierHistory.name}.png`;
            a.click();
            URL.revokeObjectURL(url);
            window.open(`https://wa.me/${phone}?text=${encodeURIComponent(textMsg)}`, '_blank');
          }
        } catch (error) {
          console.error("Error sharing:", error);
        } finally {
          setIsGeneratingImage(false);
        }
      }, 'image/png');
    } catch (err) {
      console.error(err);
      setIsGeneratingImage(false);
    }
  };

  const filteredSuppliers = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    const baseList = [...suppliers].sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));
    if (!term) return baseList;
    return baseList.filter(s => 
      (s.name && s.name.toLowerCase().includes(term)) || 
      (s.phone && s.phone.includes(term))
    );
  }, [suppliers, searchTerm]);

  const handleAddSupplier = (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      name: newSupplier.name,
      phone: newSupplier.phone,
      balance: Number(newSupplier.balance) || 0,
      date: fromDateTimeLocalValue(newSupplier.date),
    };
    if (editingSupplier) {
      updateSupplier(editingSupplier.id, payload);
    } else {
      addSupplier(payload);
    }
    closeSupplierModal();
  };

  const closeSupplierModal = () => {
    setIsAddSupplierModalOpen(false);
    setEditingSupplier(null);
    setNewSupplier({ name: '', phone: '', balance: '', date: toDateTimeLocalValue() });
  };

  const openEditSupplierModal = (supplier: Supplier) => {
    setEditingSupplier(supplier);
    setNewSupplier({
      name: supplier.name,
      phone: supplier.phone,
      balance: supplier.balance === 0 ? '' : supplier.balance,
      date: toDateTimeLocalValue(supplier.date || supplier.createdAt)
    });
    setIsAddSupplierModalOpen(true);
  };

  const [supplierToDelete, setSupplierToDelete] = useState<Supplier | null>(null);
  const [isDeletingSupplier, setIsDeletingSupplier] = useState(false);

  const handleDeleteSupplier = (supplier: Supplier) => {
    setSupplierToDelete(supplier);
  };

  const handleConfirmDeleteSupplier = async () => {
    if (!supplierToDelete) return;
    setIsDeletingSupplier(true);
    try {
      await deleteSupplier(supplierToDelete.id);
      setSupplierToDelete(null);
    } catch (err: any) {
      console.error(err);
      alert('حدث خطأ أثناء حذف المورد: ' + (err?.message || String(err)));
    } finally {
      setIsDeletingSupplier(false);
    }
  };

  const handlePaymentSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingPayment) return;
    const numericAmount = Number(paymentAmount);
    if (!paymentSupplier || !Number.isFinite(numericAmount) || numericAmount <= 0) return;

    setIsSubmittingPayment(true);
    try {
      await recordSupplierPayment(paymentSupplier.id, numericAmount, fromDateTimeLocalValue(paymentDate));
      setPaymentSupplier(null);
      setPaymentAmount('');
      setPaymentDate(toDateTimeLocalValue());
    } catch (err: any) {
      console.error(err);
      alert('حدث خطأ أثناء تسجيل السداد للمورد: ' + (err?.message || String(err)));
    } finally {
      setIsSubmittingPayment(false);
    }
  };

  const getWhatsAppText = (purchase: any) => {
    try {
      const s = suppliers.find(su => su.id === purchase.supplierId);
      let text = `مرحباً ${s?.name || ''}،\n\n`;
      text += `تفاصيل فاتورة المشتريات رقم #${(purchase.id || '').slice(-6).toUpperCase()}\n`;
      text += `التاريخ: ${new Date(purchase.date || new Date()).toLocaleDateString('ar-EG')}\n\n`;
      
      text += `*الأصناف:*\n`;
      (purchase.items || []).forEach((item: any, idx: number) => {
        const invItem = inventory.find(i => i.id === item.itemId);
        const qty = item.quantity || 0;
        const price = item.price ?? item.unitPrice ?? 0;
        text += `${idx + 1}- ${invItem ? invItem.name : 'صنف محذوف'} | ${qty} x ${price.toLocaleString()} = ${(qty * price).toLocaleString()} ج.م\n`;
      });
      
      const total = purchase.total || 0;
      const paid = purchase.paid || 0;
      
      text += `\n*الإجمالي النهائي:* ${total.toLocaleString()} ج.م\n`;
      text += `*المدفوع:* ${paid.toLocaleString()} ج.م\n`;
      
      if (total - paid > 0) {
        text += `*المتبقي:* ${(total - paid).toLocaleString()} ج.م\n`;
      }
      text += `\nشكراً لك! - ${businessProfile?.name || 'الشركة'}`;

      return text;
    } catch (error) {
      console.error(error);
      return '';
    }
  };

  const handleSharePurchaseWhatsApp = async () => {
    if (!printingPurchase) return;
    const s = suppliers.find(su => su.id === printingPurchase.supplierId);
    if (!s?.phone) {
      alert("المورد ليس لديه رقم هاتف مسجل للمراسلة عبر واتساب.");
      return;
    }

    // 1. Open popup immediately to preserve user gesture
    let waWindow = (window as any)._waWindow;
    if (!waWindow) {
        waWindow = window.open('about:blank', '_blank');
        if (waWindow) {
          waWindow.document.write('<html dir="rtl"><body style="font-family: system-ui; text-align: center; padding-top: 50px;"><h3>جاري تجهيز الفاتورة كصورة لفتح واتساب...</h3><p>برجاء الانتظار لثواني معدودة</p></body></html>');
        }
    }
    (window as any)._waWindow = null;

    try {
      setIsGeneratingImage(true);
      const element = document.getElementById('purchase-invoice-printable-area');
      if (!element) return;
      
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
          const textMsg = `مرفق تفاصيل فاتورة المشتريات رقم ${printingPurchase.id.slice(-6)}.`;
          const waUrl = `https://wa.me/${formatWhatsAppPhone(s.phone)}?text=${encodeURIComponent(textMsg)}`;
          
          let copied = false;
          if (navigator.clipboard && window.ClipboardItem) {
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
          const link = document.createElement('a');
          link.href = url;
          link.download = `purchase_invoice_${printingPurchase.id}.png`;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          setTimeout(() => URL.revokeObjectURL(url), 100);
          
          if (waWindow) {
            waWindow.location.href = waUrl;
          } else {
            window.open(waUrl, '_blank');
          }

          // Alert after everything is triggered
          if (copied) {
              alert('تم نسخ الفاتورة كصورة وتحميلها\n\n- سيتم فتح الواتساب الآن.\n- يمكنك عمل "لصق" (Paste) لإرسال الصورة للمورد مباشرةً.');
          } else {
              alert('تم تحميل الفاتورة كصورة\n\n- سيتم فتح الواتساب الآن.\n- يمكنك إرفاق الصورة المحملة داخل المحادثة للمورد.');
          }
        } catch (err) {
          console.error(err);
          if (waWindow) waWindow.close();
        } finally {
          setIsGeneratingImage(false);
        }
        
      }, 'image/png', 1.0);
    } catch (error) {
      console.error('Error generating or sharing image:', error);
      if (waWindow) waWindow.close();
      setIsGeneratingImage(false);
      alert('حدث خطأ أثناء محاولة المشاركة عبر واتساب.');
    }
  };

  const handleCreatePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingPurchase) return;
    
    // Validate
    const validItems = purchaseItems.filter(i => 
      ((!i.isNew && i.inventoryId !== '') || (i.isNew && i.newName.trim() !== '' && i.newSellPrice > 0)) && 
      i.qty > 0 && i.cost > 0
    );

    if (!selectedSupplierId || validItems.length === 0) return;

    setIsSubmittingPurchase(true);
    try {
      let total = 0;
      const finalItems = [];
      const chosenIsoDate = fromDateTimeLocalValue(purchaseDate);

      for (const item of validItems) {
        const lineCost = roundMoney(item.qty * item.cost);
        total = roundMoney(total + lineCost);
        
        let finalItemId = item.inventoryId;
        if (item.isNew) {
          finalItemId = await addInventoryItem({
            code: `NEW-${Math.floor(Math.random() * 10000)}`,
            name: item.newName,
            brand: '',
            compatibleCars: '',
            category: 'عام',
            storageLocation: '',
            quantity: 0,
            purchasePrice: item.cost,
            sellPrice: item.newSellPrice,
            date: chosenIsoDate
          });
        }
        
        finalItems.push({ itemId: finalItemId, quantity: item.qty, price: item.cost });
      }

      await createPurchase({
        date: chosenIsoDate,
        supplierId: selectedSupplierId,
        items: finalItems,
        total,
        paid: paidAmount
      });

      setIsPurchaseModalOpen(false);
      setPurchaseItems([{ inventoryId: '', isNew: false, newName: '', newSellPrice: 0, qty: 1, cost: 0 }]);
      setSelectedSupplierId('');
      setPurchaseDate(toDateTimeLocalValue());
      setPaidAmount(0);
    } catch (err: any) {
      console.error(err);
      alert('حدث خطأ أثناء تسجيل عملية الشراء: ' + (err?.message || String(err)));
    } finally {
      setIsSubmittingPurchase(false);
    }
  };

  return (
    <>
    <div className={`space-y-6 ${selectedSupplierHistory || printingPurchase ? 'print:hidden' : ''}`}>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-extrabold text-[#0A041A] dark:text-[#F4F7FF] tracking-tight">حسابات الموردين والمشتريات</h2>
          <p className="mt-1 text-sm text-[#47516B] dark:text-[#A1ABCA]">إدارة بيانات الموردين وتسجيل عمليات الشراء التي تُسمِّع في المخزن فوراً</p>
        </div>
        <div className="flex gap-3 flex-wrap">
          <button 
            onClick={() => {
              setPurchaseDate(toDateTimeLocalValue());
              setIsPurchaseModalOpen(true);
            }}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0A041A] dark:bg-[#FAB55A] px-4 py-2.5 text-sm font-bold text-white dark:text-[#0A041A] transition-colors hover:bg-[#1C1730] dark:hover:bg-[#F2A541] cursor-pointer shadow-sm border border-[#25203B] dark:border-transparent"
          >
            <ShoppingCart className="h-4 w-4 text-[#FAB55A] dark:text-[#0A041A]" />
            شراء أصناف وتوريد
          </button>
          <button 
            onClick={() => {
              setEditingSupplier(null);
              setNewSupplier({ name: '', phone: '', balance: '', date: toDateTimeLocalValue() });
              setIsAddSupplierModalOpen(true);
            }}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#5496FA] px-5 py-2.5 text-sm font-bold text-white transition-colors hover:bg-[#3B82F6] cursor-pointer shadow-sm shadow-[#5496FA]/25 border-none"
          >
            <Plus className="h-4 w-4" />
            مورد جديد
          </button>
        </div>
      </div>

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
              placeholder="بحث باسم المورد..."
            />
          </div>
        </div>
        
        {/* Mobile View: Supplier Cards */}
        <div className="block md:hidden px-3 py-3 space-y-3">
          {filteredSuppliers.length === 0 ? (
            <div className="text-center py-8 text-[#78839E] dark:text-[#A1ABCA]">
              لا يوجد موردين مطابقين للبحث
            </div>
          ) : (
            filteredSuppliers.map((supplier) => (
              <div 
                key={supplier.id}
                className="bg-[#F5F8FF] dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#25203B] rounded-xl p-3.5 space-y-3"
              >
                <div className="flex justify-between items-start gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-10 h-10 rounded-xl bg-[#EEF4FE] dark:bg-[#110E1E] border border-[#D4E1F5] dark:border-[#2E284A] flex items-center justify-center text-[#2E74E8] dark:text-[#5496FA] shrink-0 font-bold">
                      <Factory className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="font-bold text-[#0A041A] dark:text-[#F4F7FF] text-base leading-tight">
                        {supplier.name}
                      </h4>
                      {supplier.phone && (
                        <div className="flex items-center gap-2 mt-1">
                          <a 
                            href={`tel:${supplier.phone}`} 
                            className="text-xs font-mono font-medium text-[#2E74E8] dark:text-[#5496FA] hover:underline tabular-nums"
                            dir="ltr"
                          >
                            {supplier.phone}
                          </a>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="text-left">
                    <span className="block text-[10px] text-[#78839E] dark:text-[#A1ABCA] font-medium">الرصيد المستحق</span>
                    <span className={`font-extrabold text-base font-mono tabular-nums ${supplier.balance > 0 ? 'text-[#DC2626] dark:text-red-400' : supplier.balance < 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-[#0A041A] dark:text-[#F4F7FF]'}`}>
                      {Math.abs(supplier.balance).toLocaleString()} <span className="text-[11px] font-normal">ج.م</span>
                    </span>
                    <div className="mt-0.5">
                      {supplier.balance > 0 && <span className="text-[10px] font-bold text-[#DC2626] dark:text-red-400 bg-red-500/10 px-1.5 py-0.5 rounded">مطلوب للمورد</span>}
                      {supplier.balance < 0 && <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded">دائن للمحل</span>}
                      {supplier.balance === 0 && <span className="text-[10px] font-bold text-[#47516B] dark:text-[#A1ABCA] bg-white dark:bg-[#110E1E] px-1.5 py-0.5 rounded border border-[#E1EAF8] dark:border-[#2E284A]">خالص</span>}
                    </div>
                  </div>
                </div>

                {/* Action Bar */}
                <div className="flex items-center justify-between pt-2 border-t border-[#E1EAF8] dark:border-[#25203B] flex-wrap gap-2">
                  <div className="flex items-center gap-1.5">
                    <button 
                      onClick={() => setSelectedSupplierHistory(supplier)}
                      className="px-3 py-1.5 bg-[#EEF4FE] dark:bg-[#110E1E] text-[#2E74E8] dark:text-[#5496FA] rounded-lg font-bold text-xs hover:bg-[#5496FA] hover:text-white transition-colors border border-[#D4E1F5] dark:border-[#2E284A] flex items-center gap-1 cursor-pointer"
                    >
                      <History className="w-3.5 h-3.5" />
                      <span>كشف الحساب</span>
                    </button>

                    {supplier.phone && (
                      <a
                        href={`https://wa.me/${formatWhatsAppPhone(supplier.phone)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-1.5 bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-400 rounded-lg hover:bg-emerald-500/20 transition-colors cursor-pointer flex items-center justify-center"
                        title="مراسلة عبر واتساب"
                      >
                        <MessageCircle className="w-4 h-4" />
                      </a>
                    )}

                    {supplier.balance > 0 && (
                      <button 
                        onClick={() => {
                          setPaymentSupplier(supplier);
                          setPaymentAmount(supplier.balance);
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
                      onClick={() => openEditSupplierModal(supplier)}
                      className="p-1.5 bg-white dark:bg-[#110E1E] border border-[#E1EAF8] dark:border-[#2E284A] text-[#47516B] dark:text-[#A1ABCA] rounded-lg hover:bg-[#EEF4FE] hover:text-[#2E74E8] dark:hover:text-[#5496FA] transition-colors cursor-pointer"
                      title="تعديل"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button 
                      onClick={() => handleDeleteSupplier(supplier)}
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
                <th className="px-6 py-4">اسم المورد</th>
                <th className="px-6 py-4">رقم الهاتف</th>
                <th className="px-6 py-4">الرصيد المستحق (ج.م)</th>
                <th className="px-6 py-4">حالة الحساب</th>
                <th className="px-6 py-4 text-center">الإجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E1EAF8] dark:divide-[#25203B] text-sm">
              {filteredSuppliers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-6 py-8 text-center text-[#78839E] dark:text-[#A1ABCA]">
                    لا يوجد موردين مطابقين للبحث
                  </td>
                </tr>
              ) : (
                filteredSuppliers.map((supplier) => (
                  <tr key={supplier.id} className="hover:bg-[#F5F8FF]/70 dark:hover:bg-[#181429]/70 transition-colors">
                    <td className="px-6 py-4 font-bold text-[#0A041A] dark:text-[#F4F7FF]">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-xl bg-[#EEF4FE] dark:bg-[#181429] border border-[#D4E1F5] dark:border-[#2E284A] flex items-center justify-center text-[#2E74E8] dark:text-[#5496FA]">
                          <Factory className="w-4 h-4" />
                        </div>
                        {supplier.name}
                      </div>
                    </td>
                    <td className="px-6 py-4 font-mono text-[#47516B] dark:text-[#A1ABCA] tabular-nums">{supplier.phone}</td>
                    <td className="px-6 py-4 font-extrabold tabular-nums" dir="ltr">
                      <span className={supplier.balance > 0 ? 'text-[#DC2626] dark:text-red-400' : supplier.balance < 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-[#0A041A] dark:text-[#F4F7FF]'}>
                        {Math.abs(supplier.balance).toLocaleString()}
                      </span>
                    </td>
                    <td className="px-6 py-4">
                      {supplier.balance > 0 && <span className="px-2.5 py-1 rounded-md text-[11px] font-bold bg-red-500/10 text-[#DC2626] dark:text-red-400 whitespace-nowrap">مطلوب تسديده للمورد</span>}
                      {supplier.balance < 0 && <span className="px-2.5 py-1 rounded-md text-[11px] font-bold bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 whitespace-nowrap">الورشة دائنة للمورد</span>}
                      {supplier.balance === 0 && <span className="px-2.5 py-1 rounded-md text-[11px] font-bold bg-[#F5F8FF] dark:bg-[#181429] text-[#47516B] dark:text-[#A1ABCA] border border-[#E1EAF8] dark:border-[#2E284A] whitespace-nowrap">خالص</span>}
                    </td>
                    <td className="px-6 py-4 text-center">
                      <div className="flex items-center justify-center gap-2">
                        <button 
                          onClick={() => setSelectedSupplierHistory(supplier)}
                          className="inline-flex items-center justify-center gap-2 px-3 py-2 bg-[#F5F8FF] dark:bg-[#181429] text-[#0A041A] dark:text-[#F4F7FF] border border-[#E1EAF8] dark:border-[#2E284A] rounded-lg font-bold text-xs hover:bg-[#EEF4FE] dark:hover:bg-[#201B36] transition-colors cursor-pointer"
                        >
                          <History className="w-4 h-4 text-[#2E74E8] dark:text-[#5496FA]" />
                          السجل
                        </button>
                        {supplier.phone && (
                          <a
                            href={`https://wa.me/${formatWhatsAppPhone(supplier.phone)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center justify-center w-8 h-8 bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-400 rounded-lg hover:bg-emerald-500/20 transition-colors cursor-pointer"
                            title="مراسلة عبر واتساب"
                          >
                            <MessageCircle className="w-4 h-4" />
                          </a>
                        )}
                        {supplier.balance > 0 && (
                          <button 
                            onClick={(e) => {
                              e.stopPropagation();
                              setPaymentSupplier(supplier);
                              setPaymentAmount(supplier.balance);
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
                            openEditSupplierModal(supplier);
                          }}
                          className="inline-flex items-center justify-center w-8 h-8 bg-white dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#2E284A] text-[#47516B] dark:text-[#A1ABCA] rounded-lg hover:bg-[#EEF4FE] hover:text-[#2E74E8] dark:hover:text-[#5496FA] transition-colors cursor-pointer"
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                        <button 
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteSupplier(supplier);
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

      {/* Supplier Statement Modal */}
      {selectedSupplierHistory && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0A041A]/70 backdrop-blur-sm p-2 sm:p-4 print:p-0 print:bg-transparent print:backdrop-blur-none print:items-start print:block print:static print:inset-auto">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl overflow-hidden flex flex-col max-h-[92vh] print:max-h-none print:max-w-none print:w-full print:mx-0 print:h-auto print:shadow-none print:rounded-none border border-[#E1EAF8] print:border-none print:overflow-visible">
            <div className="px-4 sm:px-6 py-3.5 border-b border-[#E1EAF8] dark:border-[#25203B] flex flex-wrap gap-2 justify-between items-center bg-[#F5F8FF] dark:bg-[#181429] print:hidden">
              <h3 className="font-extrabold text-base sm:text-lg text-[#0A041A] dark:text-[#F4F7FF] flex items-center gap-2">
                <History className="w-5 h-5 text-[#2E74E8] dark:text-[#5496FA]" />
                كشف حساب مورد
              </h3>
              <div className="flex items-center gap-2">
                 <button 
                   onClick={handleShareWhatsApp} 
                   disabled={isGeneratingImage || !selectedSupplierHistory.phone}
                   className="inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2 bg-[#0F9D6E] text-white rounded-xl font-bold text-xs hover:bg-[#0D855C] transition-colors border-none cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-sm"
                 >
                    {isGeneratingImage ? <Loader2 className="w-4 h-4 animate-spin" /> : <Share2 className="w-4 h-4" />}
                    <span>مشاركة واتساب</span>
                 </button>
                 <button onClick={handlePrintStatement} className="inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2 bg-[#5496FA] text-white rounded-xl font-bold text-xs hover:bg-[#3B82F6] transition-colors border-none cursor-pointer shadow-sm">
                    <Printer className="w-4 h-4" />
                    <span>طباعة</span>
                 </button>
                 <button onClick={() => setSelectedSupplierHistory(null)} className="text-[#78839E] hover:text-[#DC2626] transition-colors cursor-pointer bg-transparent border-none p-1">
                   <X className="w-6 h-6" />
                 </button>
              </div>
            </div>
            
            {/* Printable Supplier Statement Body - Always crisp white */}
            <div id="supplier-statement-printable-area" className="p-4 sm:p-6 overflow-y-auto space-y-6 print:overflow-visible print:p-2 bg-white text-[#0A041A]">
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
                    <h2 className="text-xl sm:text-2xl font-bold text-[#0A041A] mb-1">كشف حساب مورد</h2>
                    <div className="text-xs sm:text-sm font-bold text-[#47516B] tabular-nums">
                      <span>تاريخ التقرير: {new Date().toLocaleDateString('ar-EG')}</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row justify-between items-stretch sm:items-center bg-[#F5F8FF] p-4 rounded-xl border border-[#E1EAF8] gap-4 print:bg-transparent print:border-none print:p-0 print:items-end print:mb-6">
                <div className="flex items-center gap-3 text-right print:gap-2">
                  <div className="w-12 h-12 rounded-full bg-white flex items-center justify-center text-[#2E74E8] dark:text-[#5496FA] shadow-sm print:hidden flex-shrink-0 min-w-[48px]" dir="ltr">
                    <Factory className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="font-bold text-[#0A041A] text-base sm:text-lg print:text-xl">اسم المورد: {selectedSupplierHistory.name || 'مورد'}</h3>
                    <p className="text-xs sm:text-sm text-[#47516B] font-mono mt-0.5 print:text-[#0A041A] tabular-nums">
                      رقم الهاتف: {selectedSupplierHistory.phone ? selectedSupplierHistory.phone : 'غير مسجل'}
                    </p>
                  </div>
                </div>
                <div className="text-left bg-white px-5 py-3 rounded-xl shadow-sm border border-[#E1EAF8] w-full sm:w-auto print:shadow-none print:px-4">
                  <p className="text-xs text-[#47516B] font-bold mb-1 block">الرصيد المالي الحالي</p>
                  <p className={`text-2xl font-black tabular-nums ${selectedSupplierHistory.balance > 0 ? 'text-[#DC2626]' : selectedSupplierHistory.balance < 0 ? 'text-[#0F9D6E]' : 'text-[#0A041A]'} print:text-black font-mono`} dir="ltr">
                    {Math.abs(selectedSupplierHistory.balance).toLocaleString()} <span className="text-xs text-[#78839E] print:text-black">ج.م</span>
                  </p>
                  <p className="text-[11px] text-[#47516B] mt-0.5 text-center font-bold print:text-black">
                    {selectedSupplierHistory.balance > 0 ? 'مطلوب تسديده للمورد' : selectedSupplierHistory.balance < 0 ? 'رصيد دائن للمحل' : 'حساب خالص غير مدين'}
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto print:overflow-visible w-full rounded-xl border border-[#E1EAF8] print:border-none">
                <table className="w-full text-right border-collapse min-w-[650px] print:min-w-0">
                  <thead className="bg-[#EEF4FE]">
                    <tr>
                      <th className="px-3.5 py-3 border-b border-[#E1EAF8] font-bold text-[#47516B] text-xs sm:text-sm print:text-black">التاريخ</th>
                      <th className="px-3.5 py-3 border-b border-[#E1EAF8] font-bold text-[#47516B] text-xs sm:text-sm print:text-black w-2/5">البيان</th>
                      <th className="px-3.5 py-3 border-b border-[#E1EAF8] font-bold text-[#47516B] text-xs sm:text-sm text-center print:text-black">حركة دائنة (للمورد)</th>
                      <th className="px-3.5 py-3 border-b border-[#E1EAF8] font-bold text-[#47516B] text-xs sm:text-sm text-center print:text-black">حركة مدينة (سداد)</th>
                      <th className="px-3.5 py-3 border-b border-[#E1EAF8] font-bold text-[#47516B] text-xs sm:text-sm text-center print:text-black">الرصيد (ج.م)</th>
                      <th className="px-3.5 py-3 border-b border-[#E1EAF8] font-bold text-[#47516B] text-xs sm:text-sm text-center print:hidden">إجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E1EAF8]">
                    {ledgerEntries.length > 0 ? (
                      ledgerEntries.map((row: any, idx) => (
                        <tr key={`${row.id}-${idx}`} className={row.isInitial ? 'bg-[#F5F8FF] print:bg-gray-100' : 'hover:bg-[#F5F8FF]/60 transition-colors'}>
                          <td className="px-3.5 py-3 text-xs sm:text-sm text-[#47516B] font-mono whitespace-nowrap print:text-black tabular-nums">{row.date}</td>
                          <td className="px-3.5 py-3 text-xs sm:text-sm text-[#0A041A] font-bold print:text-black">{row.description}</td>
                          <td className="px-3.5 py-3 text-xs sm:text-sm text-center text-[#DC2626] font-bold print:text-black font-mono tabular-nums" dir="ltr">
                            {row.credit > 0 ? row.credit.toLocaleString() : '-'}
                          </td>
                          <td className="px-3.5 py-3 text-xs sm:text-sm text-center text-[#0F9D6E] font-bold print:text-black font-mono tabular-nums" dir="ltr">
                            {row.debit > 0 ? row.debit.toLocaleString() : '-'}
                          </td>
                          <td className="px-3.5 py-3 text-xs sm:text-sm text-center font-bold print:text-black font-mono tabular-nums" dir="ltr">
                            <span className={row.balance > 0 ? 'text-[#DC2626] print:text-black' : row.balance < 0 ? 'text-[#0F9D6E] print:text-black' : 'text-[#47516B] print:text-black'}>
                              {Math.abs(row.balance).toLocaleString()} {row.balance > 0 ? 'دائن' : row.balance < 0 ? 'مدين' : ''}
                            </span>
                          </td>
                          <td className="px-3.5 py-3 text-xs sm:text-sm text-center print:hidden">
                            {row.isPurchase && row.rawPurchase && (
                              <button 
                                onClick={(e) => {
                                  e.preventDefault();
                                  const s = suppliers.find(su => su.id === row.rawPurchase.supplierId);
                                  if (!s?.phone) {
                                    alert("المورد ليس لديه رقم هاتف مسجل للمراسلة عبر واتساب.");
                                    return;
                                  }
                                  
                                  const phone = formatWhatsAppPhone(s.phone);
                                  const textMsg = `مرحباً،\nمرفق تفاصيل فاتورة المشتريات رقم: ${row.rawPurchase.id.slice(-6).toUpperCase()}\nبتاريخ: ${new Date(row.rawPurchase.date).toLocaleDateString('ar-EG')}\nالإجمالي: ${row.rawPurchase.total.toLocaleString()} ج.م\nالمدفوع: ${row.rawPurchase.paid.toLocaleString()} ج.م\nالمتبقي: ${(row.rawPurchase.total - row.rawPurchase.paid).toLocaleString()} ج.م`;
                                  window.open(`https://wa.me/${phone}?text=${encodeURIComponent(textMsg)}`, '_blank');
                                }}
                                className="inline-block text-[#0F9D6E] hover:text-[#0D855C] transition-colors p-1 cursor-pointer bg-transparent border-none"
                                title="مشاركة الفاتورة عبر واتساب"
                              >
                                <Share2 className="w-4 h-4" />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={6} className="px-3.5 py-8 text-center text-[#78839E] font-bold print:text-black">لا توجد حركات مسجلة للمورد</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
            
            <div className="p-4 border-t border-[#E1EAF8] dark:border-[#25203B] bg-[#F5F8FF] dark:bg-[#181429] flex justify-end print:hidden">
               <button onClick={() => setSelectedSupplierHistory(null)} className="px-6 py-2 bg-white dark:bg-[#110E1E] border border-[#E1EAF8] dark:border-[#2E284A] text-[#0A041A] dark:text-[#F4F7FF] rounded-xl font-bold hover:bg-[#EEF4FE] dark:hover:bg-[#201B36] transition-colors cursor-pointer text-sm shadow-xs">
                 إغلاق النافذة
               </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Supplier Modal */}
      {isAddSupplierModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0A041A]/65 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-[#110E1E] border border-[#E1EAF8] dark:border-[#25203B] rounded-2xl shadow-2xl w-full max-w-md overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-6 py-4 border-b border-[#E1EAF8] dark:border-[#25203B] bg-[#F5F8FF] dark:bg-[#181429] flex justify-between items-center">
              <h3 className="text-lg font-extrabold text-[#0A041A] dark:text-[#F4F7FF]">{editingSupplier ? 'تعديل بيانات المورد' : 'إضافة مورد جديد'}</h3>
              <button onClick={closeSupplierModal} className="text-[#78839E] hover:text-[#DC2626] cursor-pointer bg-transparent border-none"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleAddSupplier} className="p-6 overflow-y-auto space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#47516B] dark:text-[#A1ABCA]">اسم المورد المعتمد</label>
                <input required type="text" value={newSupplier.name} onChange={e => setNewSupplier({...newSupplier, name: e.target.value})} className="w-full border border-[#D4E1F5] dark:border-[#2E284A] bg-white dark:bg-[#181429] text-[#0A041A] dark:text-[#F4F7FF] rounded-xl px-3.5 py-2.5 text-sm focus:ring-2 focus:ring-[#5496FA]/25 focus:border-[#5496FA] focus:outline-none" />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#47516B] dark:text-[#A1ABCA]">رقم هاتف المورد (اختياري)</label>
                <input type="tel" value={newSupplier.phone} onChange={e => setNewSupplier({...newSupplier, phone: e.target.value})} className="w-full border border-[#D4E1F5] dark:border-[#2E284A] bg-white dark:bg-[#181429] text-[#0A041A] dark:text-[#F4F7FF] rounded-xl px-3.5 py-2.5 text-sm focus:ring-2 focus:ring-[#5496FA]/25 focus:border-[#5496FA] focus:outline-none tabular-nums" dir="ltr" />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#47516B] dark:text-[#A1ABCA]">الرصيد الافتتاحي (ج.م)</label>
                <input 
                  type="number" 
                  step="any"
                  placeholder="0"
                  value={newSupplier.balance} 
                  onChange={e => setNewSupplier({...newSupplier, balance: e.target.value === '' ? '' : Number(e.target.value)})} 
                  className="w-full border border-[#D4E1F5] dark:border-[#2E284A] bg-white dark:bg-[#181429] text-[#0A041A] dark:text-[#F4F7FF] rounded-xl px-3.5 py-2.5 text-sm focus:ring-2 focus:ring-[#5496FA]/25 focus:border-[#5496FA] focus:outline-none tabular-nums" 
                />
                <p className="text-[10px] text-[#78839E] dark:text-[#A1ABCA]">الموجب يعني أن للمورد مستحقات لديك سابقة.</p>
              </div>
              <DateTimeField
                label="تاريخ ووقت التسجيل"
                value={newSupplier.date}
                onChange={(val) => setNewSupplier({ ...newSupplier, date: val })}
              />
              <div className="pt-4 flex justify-end gap-3 border-t border-[#E1EAF8] dark:border-[#25203B] mt-6">
                <button type="button" onClick={closeSupplierModal} className="px-4 py-2 text-sm font-bold text-[#47516B] dark:text-[#A1ABCA] bg-[#F5F8FF] dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#2E284A] rounded-xl hover:bg-[#EEF4FE] dark:hover:bg-[#201B36] cursor-pointer">إلغاء</button>
                <button type="submit" className="px-5 py-2 text-sm font-bold text-white bg-[#5496FA] rounded-xl hover:bg-[#3B82F6] cursor-pointer shadow-sm shadow-[#5496FA]/25">{editingSupplier ? 'تحديث البيانات' : 'حفظ المورد'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Purchase Modal (Supplies directly to inventory) */}
      {isPurchaseModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0A041A]/65 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-[#110E1E] border border-[#E1EAF8] dark:border-[#25203B] rounded-2xl shadow-2xl w-full max-w-3xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-6 py-4 border-b border-[#E1EAF8] dark:border-[#25203B] flex justify-between items-center bg-[#F5F8FF] dark:bg-[#181429]">
              <div className="flex items-center gap-2 text-[#0A041A] dark:text-[#F4F7FF]">
                <ShoppingCart className="w-5 h-5 text-[#FAB55A]" />
                <h3 className="text-lg font-extrabold">تسجيل عملية شراء بضاعة</h3>
              </div>
              <button onClick={() => setIsPurchaseModalOpen(false)} className="text-[#78839E] hover:text-[#DC2626] cursor-pointer bg-transparent border-none"><X className="w-5 h-5" /></button>
            </div>
            
            <form onSubmit={handleCreatePurchase} className="p-6 overflow-y-auto space-y-6">
              
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                <div className="space-y-1.5">
                  <label className="text-xs sm:text-sm font-bold text-[#47516B] dark:text-[#A1ABCA]">المورد</label>
                  <select required value={selectedSupplierId} onChange={e => setSelectedSupplierId(e.target.value)} className="w-full border border-[#D4E1F5] dark:border-[#2E284A] bg-white dark:bg-[#181429] text-[#0A041A] dark:text-[#F4F7FF] rounded-xl px-3.5 py-2.5 text-sm focus:ring-2 focus:ring-[#5496FA]/25 focus:border-[#5496FA] focus:outline-none">
                    <option value="">-- اختر المورد --</option>
                    {suppliers.map(s => <option key={s.id} value={s.id}>{s.name} ({s.phone})</option>)}
                  </select>
                </div>
                <DateTimeField
                  label="تاريخ ووقت التوريد"
                  value={purchaseDate}
                  onChange={setPurchaseDate}
                  required
                />
              </div>

              <div>
                <h4 className="font-bold text-sm text-[#0A041A] dark:text-[#F4F7FF] mb-3">تفاصيل البضاعة الواردة (تُضاف للمخزون فوراً)</h4>
                <div className="space-y-3">
                  {purchaseItems.map((item, idx) => (
                    <div key={idx} className="flex flex-col gap-2 bg-[#F5F8FF] dark:bg-[#181429] p-3.5 rounded-xl border border-[#E1EAF8] dark:border-[#25203B]">
                       <div className="flex items-center justify-between mb-1">
                          <span className="text-xs font-bold text-[#47516B] dark:text-[#A1ABCA]">الصنف #{idx + 1}</span>
                          <div className="flex items-center gap-3">
                            <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-[#2E74E8] dark:text-[#5496FA]">
                              <input type="checkbox" checked={item.isNew} onChange={(e) => {
                                const newItems = [...purchaseItems];
                                newItems[idx].isNew = e.target.checked;
                                setPurchaseItems(newItems);
                              }} />
                              صنف جديد (إضافة للمخزن)
                            </label>
                            {purchaseItems.length > 1 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setPurchaseItems(purchaseItems.filter((_, i) => i !== idx));
                                }}
                                className="text-[#78839E] hover:text-[#DC2626] p-1 rounded hover:bg-red-500/10 transition-colors cursor-pointer bg-transparent border-none"
                                title="حذف الصنف"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                       </div>
                       
                       {item.isNew ? (
                         <div className="flex flex-col gap-2">
                           <input 
                             type="text" placeholder="اسم الصنف الجديد" required
                             value={item.newName}
                             onChange={(e) => {
                                const newItems = [...purchaseItems];
                                newItems[idx].newName = e.target.value;
                                setPurchaseItems(newItems);
                             }}
                             className="w-full border border-[#D4E1F5] dark:border-[#2E284A] rounded-xl px-3 py-2 text-sm focus:ring-2 focus:ring-[#5496FA]/25 focus:border-[#5496FA] focus:outline-none bg-white dark:bg-[#110E1E] text-[#0A041A] dark:text-[#F4F7FF]"
                           />
                           <input 
                             type="number" min="0" step="any" placeholder="سعر البيع للجمهور" required
                             value={item.newSellPrice || ''}
                             onChange={(e) => {
                                const newItems = [...purchaseItems];
                                newItems[idx].newSellPrice = Number(e.target.value);
                                setPurchaseItems(newItems);
                             }}
                             className="w-full border border-[#D4E1F5] dark:border-[#2E284A] rounded-xl px-3 py-2 text-sm focus:ring-2 focus:ring-[#5496FA]/25 focus:border-[#5496FA] focus:outline-none bg-white dark:bg-[#110E1E] text-[#0A041A] dark:text-[#F4F7FF] tabular-nums"
                           />
                         </div>
                       ) : (
                         <ProductSearchSelect
                           inventory={inventory}
                           value={item.inventoryId}
                           required
                           onChange={(selected) => {
                             const newItems = [...purchaseItems];
                             newItems[idx].inventoryId = selected ? selected.id : '';
                             if (selected && (!newItems[idx].cost || newItems[idx].cost === 0)) {
                               newItems[idx].cost = selected.purchasePrice || 0;
                             }
                             setPurchaseItems(newItems);
                           }}
                           placeholder="ابحث عن صنف بالاسم أو الكود أو الماركة..."
                         />
                       )}
                       
                       <div className="flex gap-2">
                         <div className="flex-1">
                           <label className="text-[10px] text-[#47516B] dark:text-[#A1ABCA] block mb-1">الكمية الواردة</label>
                           <input 
                             type="number" min="1" placeholder="الكمية" required
                             value={item.qty || ''}
                             onChange={(e) => {
                                const newItems = [...purchaseItems];
                                newItems[idx].qty = Number(e.target.value);
                                setPurchaseItems(newItems);
                             }}
                             className="w-full border border-[#D4E1F5] dark:border-[#2E284A] rounded-xl px-3 py-2 text-sm focus:ring-2 focus:ring-[#5496FA]/25 focus:border-[#5496FA] focus:outline-none bg-white dark:bg-[#110E1E] text-[#0A041A] dark:text-[#F4F7FF] tabular-nums"
                           />
                         </div>
                         <div className="flex-1">
                           <label className="text-[10px] text-[#47516B] dark:text-[#A1ABCA] block mb-1">تكلفة الشراء للقطعة</label>
                           <input 
                             type="number" min="0" step="any" placeholder="التكلفة" required
                             value={item.cost || ''}
                             onChange={(e) => {
                                const newItems = [...purchaseItems];
                                newItems[idx].cost = Number(e.target.value);
                                setPurchaseItems(newItems);
                             }}
                             className="w-full border border-[#D4E1F5] dark:border-[#2E284A] rounded-xl px-3 py-2 text-sm focus:ring-2 focus:ring-[#5496FA]/25 focus:border-[#5496FA] focus:outline-none bg-white dark:bg-[#110E1E] text-[#0A041A] dark:text-[#F4F7FF] tabular-nums"
                           />
                         </div>
                       </div>
                    </div>
                  ))}
                  <button type="button" onClick={() => setPurchaseItems([...purchaseItems, { inventoryId: '', isNew: false, newName: '', newSellPrice: 0, qty: 1, cost: 0 }])} className="text-xs font-bold text-[#2E74E8] dark:text-[#5496FA] hover:underline cursor-pointer bg-transparent border-none">
                    + إضافة صنف آخر
                  </button>
                </div>
              </div>

              <div className="bg-[#F5F8FF] dark:bg-[#181429] p-4 rounded-xl border border-[#E1EAF8] dark:border-[#25203B]">
                <div className="flex items-center justify-between font-extrabold text-[#0A041A] dark:text-[#F4F7FF] text-lg tabular-nums">
                  <span>إجمالي التكلفة:</span>
                  <span className="text-[#2E74E8] dark:text-[#5496FA]">{purchaseItems.reduce((sum, item) => sum + (item.qty * item.cost), 0).toLocaleString()} <span className="text-sm">ج.م</span></span>
                </div>
                <div className="mt-4 pt-4 border-t border-[#E1EAF8] dark:border-[#25203B]">
                   <label className="text-xs font-bold text-[#47516B] dark:text-[#A1ABCA] block mb-1">المبلغ المدفوع كاش للمورد (ج.م)</label>
                   <input 
                     type="number" min="0" step="any" required
                     value={paidAmount} onChange={e => setPaidAmount(Number(e.target.value))}
                     className="w-full md:w-1/2 border border-[#D4E1F5] dark:border-[#2E284A] bg-white dark:bg-[#110E1E] text-[#0A041A] dark:text-[#F4F7FF] rounded-xl px-3 py-2 text-sm focus:ring-2 focus:ring-[#5496FA]/25 focus:border-[#5496FA] focus:outline-none tabular-nums"
                   />
                   <p className="text-[10px] text-[#78839E] dark:text-[#A1ABCA] mt-1">الباقي سيُضاف تلقائياً إلى مديونية المورد في حساباته.</p>
                </div>
              </div>

              <div className="pt-4 flex justify-end gap-3">
                <button type="button" disabled={isSubmittingPurchase} onClick={() => setIsPurchaseModalOpen(false)} className="px-6 py-2.5 text-sm font-bold text-[#47516B] dark:text-[#A1ABCA] bg-[#F5F8FF] dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#2E284A] rounded-xl hover:bg-[#EEF4FE] dark:hover:bg-[#201B36] cursor-pointer disabled:opacity-60">إلغاء</button>
                <button type="submit" disabled={isSubmittingPurchase} className="px-6 py-2.5 text-sm font-bold text-white bg-[#5496FA] rounded-xl hover:bg-[#3B82F6] cursor-pointer shadow-sm shadow-[#5496FA]/25 disabled:opacity-60 disabled:cursor-wait">
                  {isSubmittingPurchase ? 'جاري التسجيل...' : 'تأكيد الإدخال للمخزن'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Supplier Payment Modal */}
      {paymentSupplier && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0A041A]/65 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-[#110E1E] border border-[#E1EAF8] dark:border-[#25203B] rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden flex flex-col">
            <div className="px-5 py-4 border-b border-[#E1EAF8] dark:border-[#25203B] flex justify-between items-center bg-[#F5F8FF] dark:bg-[#181429]">
              <h3 className="font-extrabold text-lg text-[#0A041A] dark:text-[#F4F7FF] flex items-center gap-2">
                <Banknote className="w-5 h-5 text-[#2E74E8] dark:text-[#5496FA]" />
                سداد دفعة نقدية للمورد
              </h3>
              <button onClick={() => setPaymentSupplier(null)} className="text-[#78839E] hover:text-[#DC2626] transition-colors cursor-pointer border-none bg-transparent">
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <form onSubmit={handlePaymentSupplier} className="p-5 space-y-4">
              <div className="bg-[#EEF4FE] dark:bg-[#181429] p-3.5 rounded-xl border border-[#D4E1F5] dark:border-[#2E284A]">
                <p className="text-xs text-[#2E74E8] dark:text-[#5496FA] font-bold mb-1">المورد: {paymentSupplier.name}</p>
                <p className="text-sm text-[#0A041A] dark:text-[#F4F7FF] font-bold tabular-nums">المطلوب سداده: <span className="text-xl inline-block mr-1">{paymentSupplier.balance.toLocaleString()}</span> ج.م</p>
              </div>

              <div className="space-y-1.5 mt-4">
                <label className="text-sm font-bold text-[#47516B] dark:text-[#A1ABCA]">المبلغ المسدد نقداً (ج.م)</label>
                <div className="relative">
                  <input 
                    required 
                    type="number" 
                    min="0.01"
                    step="any"
                    max={paymentSupplier.balance}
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
                <button type="button" disabled={isSubmittingPayment} onClick={() => setPaymentSupplier(null)} className="px-4 py-2.5 text-sm font-bold text-[#47516B] dark:text-[#A1ABCA] bg-[#F5F8FF] dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#2E284A] rounded-xl hover:bg-[#EEF4FE] dark:hover:bg-[#201B36] cursor-pointer disabled:opacity-60">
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

      {/* Printing Purchase Invoice Modal */}
      {printingPurchase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0A041A]/70 backdrop-blur-sm p-4 print:p-0 print:bg-transparent print:backdrop-blur-none print:items-start print:block print:static print:inset-auto">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl overflow-hidden flex flex-col max-h-[90vh] print:max-h-none print:max-w-none print:w-full print:mx-0 print:h-auto print:shadow-none print:rounded-none print:border-none print:overflow-visible">
            <div className="px-6 py-4 border-b border-[#E1EAF8] dark:border-[#25203B] flex justify-between items-center bg-[#F5F8FF] dark:bg-[#181429] print:hidden">
              <h3 className="font-extrabold text-lg text-[#0A041A] dark:text-[#F4F7FF] flex items-center gap-2">
                <Printer className="w-5 h-5 text-[#2E74E8] dark:text-[#5496FA]" />
                طباعة فاتورة المشتريات
              </h3>
              <div className="flex items-center gap-3">
                 <button 
                    id="share-whatsapp-btn"
                    onClick={handleSharePurchaseWhatsApp}
                    disabled={isGeneratingImage}
                    className="flex items-center gap-2 px-4 py-2 bg-[#0F9D6E] text-white rounded-xl font-bold hover:bg-[#0D855C] transition-colors cursor-pointer border-none shadow-sm text-xs sm:text-sm disabled:opacity-70"
                 >
                   {isGeneratingImage ? <Loader2 className="w-4 h-4 animate-spin" /> : <Share2 className="w-4 h-4" />}
                   مشاركة واتساب
                 </button>
                 <button onClick={() => window.print()} className="flex items-center gap-2 px-4 py-2 bg-[#5496FA] text-white rounded-xl font-bold hover:bg-[#3B82F6] transition-colors cursor-pointer border-none shadow-sm text-xs sm:text-sm">
                   <Printer className="w-4 h-4" /> الطباعة الآن
                 </button>
                 <button onClick={() => setPrintingPurchase(null)} className="text-[#78839E] hover:text-[#DC2626] transition-colors cursor-pointer bg-transparent border-none">
                   <X className="w-6 h-6" />
                 </button>
              </div>
            </div>
            
            {/* Printable Purchase Invoice - Always crisp white */}
            <div id="purchase-invoice-printable-area" className="p-8 overflow-y-auto space-y-8 print:overflow-visible print:px-4 print:py-8 bg-white text-[#0A041A] relative">
              <div className="mb-8 border-b-2 border-[#E1EAF8] pb-6">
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
                      <h1 className="text-3xl font-bold text-[#0A041A]">{businessProfile?.name || 'اسم الشركة'}</h1>
                      <p className="text-sm font-bold text-[#47516B] mt-2 tabular-nums" dir="ltr">{businessProfile?.phone}</p>
                    </div>
                  </div>
                  <div className="text-left">
                    <h2 className="text-4xl font-bold text-[#2E74E8] dark:text-[#5496FA] mb-2 uppercase">فاتورة مشتريات</h2>
                    <p className="text-sm font-bold text-[#47516B] tabular-nums">
                      رقم الفاتورة: <span className="text-[#0A041A] font-mono">#{printingPurchase.id.slice(-6).toUpperCase()}</span>
                    </p>
                    <p className="text-sm font-bold text-[#47516B] mt-1 tabular-nums">
                      التاريخ والوقت: <span className="text-[#0A041A] font-mono">{formatArabicDateTime(printingPurchase.date)}</span>
                    </p>
                  </div>
                </div>
              </div>

              <div className="bg-[#F5F8FF] p-4 rounded-xl border border-[#E1EAF8] print:border-none print:px-0">
                <h3 className="text-sm font-bold text-[#78839E] mb-1">بيانات المورد</h3>
                {(() => {
                  const s = suppliers.find(su => su.id === printingPurchase.supplierId);
                  return (
                    <div>
                      <p className="font-bold text-lg text-[#0A041A]">{s?.name || 'غير متوفر'}</p>
                      <p className="text-sm font-bold text-[#47516B] mt-1 font-mono tabular-nums">تليفون: {s?.phone || '-'}</p>
                    </div>
                  );
                })()}
              </div>

              <div className="mt-8">
                <table className="w-full text-right border-collapse">
                  <thead className="bg-[#EEF4FE] border-y-2 border-[#E1EAF8]">
                    <tr>
                      <th className="py-3 px-4 text-sm font-bold text-[#47516B] print:text-black">م</th>
                      <th className="py-3 px-4 text-sm font-bold text-[#47516B] print:text-black">اسم الصنف والتفاصيل</th>
                      <th className="py-3 px-4 text-sm font-bold text-[#47516B] text-center print:text-black">الكمية</th>
                      <th className="py-3 px-4 text-sm font-bold text-[#47516B] text-center print:text-black">تكلفة الوحدة</th>
                      <th className="py-3 px-4 text-sm font-bold text-[#47516B] text-left print:text-black">الإجمالي</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E1EAF8]">
                    {printingPurchase.items.map((item: any, idx: number) => {
                      const invItem = inventory.find(i => i.id === item.itemId);
                      const unitPrice = item.price ?? item.unitPrice ?? 0;
                      return (
                        <tr key={idx}>
                          <td className="py-4 px-4 text-sm text-[#47516B] font-bold print:text-black tabular-nums">{idx + 1}</td>
                          <td className="py-4 px-4 print:text-black">
                            <span className="font-bold text-[#0A041A] block">{invItem ? invItem.name : 'صنف محذوف'}</span>
                            {invItem && <span className="text-xs text-[#78839E] mt-1 font-mono tabular-nums">{invItem.code}</span>}
                          </td>
                          <td className="py-4 px-4 text-sm text-center font-bold text-[#47516B] print:text-black tabular-nums" dir="ltr">{item.quantity}</td>
                          <td className="py-4 px-4 text-sm text-center font-bold text-[#47516B] print:text-black tabular-nums" dir="ltr">{unitPrice.toLocaleString()}</td>
                          <td className="py-4 px-4 text-sm font-bold text-[#0A041A] text-left print:text-black tabular-nums" dir="ltr">{(item.quantity * unitPrice).toLocaleString()} ج.م</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="mt-8 flex justify-end">
                <div className="w-full max-w-sm space-y-3">
                  <div className="flex justify-between items-center text-lg">
                    <span className="font-bold text-[#47516B] print:text-black">الإجمالي النهائي:</span>
                    <span className="font-bold text-2xl text-[#0A041A] print:text-black tabular-nums" dir="ltr">{printingPurchase.total.toLocaleString()} <span className="text-sm">ج.م</span></span>
                  </div>
                  <div className="flex justify-between items-center text-sm pt-3 border-t border-[#E1EAF8] print:border-black/20">
                    <span className="font-bold text-[#0F9D6E] print:text-black">المبلغ المدفوع:</span>
                    <span className="font-bold text-[#0F9D6E] print:text-black tabular-nums" dir="ltr">{printingPurchase.paid.toLocaleString()} ج.م</span>
                  </div>
                  {printingPurchase.total - printingPurchase.paid > 0 && (
                     <div className="flex justify-between items-center text-sm pt-3">
                       <span className="font-bold text-[#DC2626] print:text-black">المبلغ المتبقي للآجل:</span>
                       <span className="font-bold text-[#DC2626] print:text-black tabular-nums" dir="ltr">{(printingPurchase.total - printingPurchase.paid).toLocaleString()} ج.م</span>
                     </div>
                  )}
                </div>
              </div>

              <div className="mt-12 pt-8 border-t border-[#E1EAF8] flex justify-between text-xs font-bold text-[#78839E] print:text-black/50">
                <p>توقيع المستلم: ...............................</p>
                <p>توقيع المورد: ...............................</p>
              </div>
            </div>
            
            <div className="p-4 border-t border-[#E1EAF8] dark:border-[#25203B] bg-[#F5F8FF] dark:bg-[#181429] flex justify-end print:hidden">
               <button onClick={() => setPrintingPurchase(null)} className="px-6 py-2.5 bg-white dark:bg-[#110E1E] border border-[#E1EAF8] dark:border-[#2E284A] text-[#0A041A] dark:text-[#F4F7FF] rounded-xl font-bold hover:bg-[#EEF4FE] dark:hover:bg-[#201B36] transition-colors cursor-pointer">
                 إغلاق النافذة
               </button>
            </div>
          </div>
        </div>
      )}

      {/* Supplier Delete Confirmation Modal */}
      <ConfirmDeleteModal
        isOpen={!!supplierToDelete}
        onClose={() => !isDeletingSupplier && setSupplierToDelete(null)}
        onConfirm={handleConfirmDeleteSupplier}
        isDeleting={isDeletingSupplier}
        title="تأكيد حذف المورد"
        message="هل أنت متأكد من رغبتك في حذف هذا المورد وسجله نهائياً من قاعدة البيانات؟"
        itemName={supplierToDelete?.name}
        itemDetails={
          supplierToDelete ? (
            <div className="flex flex-col gap-1 mt-1 text-xs tabular-nums">
              <div>الهاتف: {supplierToDelete.phone || 'غير مسجل'}</div>
              <div>الرصيد المستحق: {supplierToDelete.balance.toLocaleString()} ج.م</div>
            </div>
          ) : undefined
        }
        warningNote="تنبيه: سيؤدي الحذف إلى إزالة سجل المورد نهائياً من النظام. لن تتمكن من التراجع عن هذه الخطوة."
        confirmText="نعم، حذف المورد"
      />
    </>
  );
}
