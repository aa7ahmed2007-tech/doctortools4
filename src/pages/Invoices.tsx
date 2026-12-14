import React, { useState, useMemo, useEffect, useRef } from 'react';
import { Plus, Minus, Search, FileText, X, Printer, Edit, Trash2, ListStart, List, Barcode, Receipt, Save, Download, MessageCircle, Share2, Loader2 } from 'lucide-react';
import { jsPDF } from 'jspdf';
import { useAppData } from '@/src/context/AppDataContext';
import InvoicePrint from '../components/InvoicePrint';
import { captureElementToCanvas, canvasToBlobAsync } from '../utils/canvasCapture';
import ConfirmDeleteModal from '../components/ConfirmDeleteModal';
import DateTimeField from '../components/DateTimeField';
import { toDateTimeLocalValue, fromDateTimeLocalValue, formatArabicDateTime } from '../utils/dateTime';

export default function Invoices() {
  const { invoices, customers, inventory, businessProfile, createInvoice, updateInvoice, deleteInvoice, addCustomer } = useAppData();
  
  const [viewMode, setViewMode] = useState<'create' | 'list'>('create');
  
  const [searchTerm, setSearchTerm] = useState('');
  const [visibleCount, setVisibleCount] = useState(50);
  
  const [editingInvoiceId, setEditingInvoiceId] = useState<string | null>(null);
  const [printingInvoiceId, setPrintingInvoiceId] = useState<string | null>(null);
  const [isPrintDirect, setIsPrintDirect] = useState(false);
  const [invoiceToDelete, setInvoiceToDelete] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Form State
  const [isQuote, setIsQuote] = useState(false);
  const [invoiceDate, setInvoiceDate] = useState<string>(() => toDateTimeLocalValue());
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [customerNameInput, setCustomerNameInput] = useState('');
  const [isCustomCustomer, setIsCustomCustomer] = useState(false);
  const [customerPhoneInput, setCustomerPhoneInput] = useState('');
  const [invoiceItems, setInvoiceItems] = useState<{ inventoryId: string, qty: number, price: number }[]>([]);
  const [discountType, setDiscountType] = useState<"percentage" | "fixed">("percentage");
  const [discountValue, setDiscountValue] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "deferred" | "partial">("cash");
  const [paidAmount, setPaidAmount] = useState(0);
  const [notes, setNotes] = useState('');
  
  // Item Search
  const [itemSearchText, setItemSearchText] = useState('');

  const [showDetailsAndPrices, setShowDetailsAndPrices] = useState(true);
  const [autoScannerActive, setAutoScannerActive] = useState(true);
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);
  const [sharingInvoiceId, setSharingInvoiceId] = useState<string | null>(null);
  const [isSharingImage, setIsSharingImage] = useState(false);
  const [isSubmittingInvoice, setIsSubmittingInvoice] = useState(false);
  const [downloadPreviewUrl, setDownloadPreviewUrl] = useState<string | null>(null);
  const [downloadPreviewFilename, setDownloadPreviewFilename] = useState<string>('');
  
  const searchInputRef = useRef<HTMLInputElement>(null);
  const printRef = useRef<HTMLDivElement>(null);
  const sharingPrintRef = useRef<HTMLDivElement>(null);

  const printingInvoice = printingInvoiceId ? invoices.find(i => i.id === printingInvoiceId) : null;
  const printingCustomer = printingInvoice ? customers.find(c => c.id === printingInvoice.customerId) : undefined;

  const dataURLtoBlob = (dataurl: string) => {
    const arr = dataurl.split(',');
    const mime = arr[0].match(/:(.*?);/)?.[1] || 'image/png';
    const bstr = atob(arr[1]);
    let n = bstr.length;
    const u8arr = new Uint8Array(n);
    while (n--) {
      u8arr[n] = bstr.charCodeAt(n);
    }
    return new Blob([u8arr], { type: mime });
  };

  const captureInvoiceCanvas = async (containerEl: HTMLElement, isPdf = false): Promise<HTMLCanvasElement> => {
    const card =
      (containerEl.id === 'invoice-card' ? containerEl : null) ||
      (containerEl.closest('#invoice-card') as HTMLElement) ||
      (containerEl.querySelector('#invoice-card') as HTMLElement) ||
      containerEl;

    return await captureElementToCanvas(card, 850, isPdf);
  };

  const downloadAsImage = async () => {
    if (!printRef.current || !printingInvoice) return;
    
    try {
      setIsSharingImage(true);
      const element = (printRef.current.firstElementChild || printRef.current) as HTMLElement;
      const canvas = await captureInvoiceCanvas(element);
      
      const blob = await canvasToBlobAsync(canvas, 'image/png');
      const blobUrl = URL.createObjectURL(blob);
      const isVoucher = !printingInvoice.isQuote && printingInvoice.items.length === 0 && printingInvoice.total === 0;
      const prefix = isVoucher ? 'سند_قبض_' : printingInvoice.isQuote ? 'quote_' : 'invoice_';
      const filename = `${prefix}${printingInvoice.invoiceNumber}.png`;
      
      setDownloadPreviewUrl(prev => {
        if (prev) URL.revokeObjectURL(prev);
        return blobUrl;
      });
      setDownloadPreviewFilename(filename);

      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      
      setIsSharingImage(false);
    } catch (err: any) {
      console.error('Error downloading invoice image:', err?.message || String(err));
      setIsSharingImage(false);
      alert('حدث خطأ أثناء محاولة حفظ المستند كصورة');
    }
  };

  const generateInvoicePdf = async (element: HTMLElement, filename: string) => {
    const canvas = await captureInvoiceCanvas(element, true);

    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
      compress: true
    });

    const pdfWidth = pdf.internal.pageSize.getWidth();
    const pdfHeight = pdf.internal.pageSize.getHeight();

    const imgData = canvas.toDataURL('image/jpeg', 0.92);
    const imgHeight = (canvas.height * pdfWidth) / canvas.width;

    let heightLeft = imgHeight;
    let position = 0;

    pdf.addImage(imgData, 'JPEG', 0, position, pdfWidth, imgHeight, undefined, 'FAST');
    heightLeft -= pdfHeight;

    while (heightLeft > 2) {
      position -= pdfHeight;
      pdf.addPage();
      pdf.addImage(imgData, 'JPEG', 0, position, pdfWidth, imgHeight, undefined, 'FAST');
      heightLeft -= pdfHeight;
    }

    pdf.save(filename);
  };

  const downloadAsPdf = async () => {
    if (!printRef.current || !printingInvoice) return;
    
    try {
      setIsSharingImage(true);
      const element = (printRef.current.firstElementChild || printRef.current) as HTMLElement;
      const isVoucher = !printingInvoice.isQuote && printingInvoice.items.length === 0 && printingInvoice.total === 0;
      const prefix = isVoucher ? 'سند_قبض_' : printingInvoice.isQuote ? 'quote_' : 'invoice_';
      await generateInvoicePdf(element, `${prefix}${printingInvoice.invoiceNumber}.pdf`);
      setIsSharingImage(false);
    } catch (err) {
      console.error('Error downloading invoice as PDF:', err?.message || String(err));
      setIsSharingImage(false);
      alert('حدث خطأ أثناء محاولة حفظ المستند كملف PDF');
    }
  };

  const handleMobileShare = async () => {
    if (!downloadPreviewUrl) return;
    try {
      const response = await fetch(downloadPreviewUrl);
      const blob = await response.blob();
      const file = new File([blob], downloadPreviewFilename || 'document.png', { type: 'image/png' });
      if (navigator.share) {
        await navigator.share({
          files: [file],
          title: 'مستند مبيعات / عرض سعر',
          text: `مشاركة المستند ${downloadPreviewFilename}`
        });
      } else {
        alert('المشاركة المحلية غير مدعومة في هذا المتصفح. يرجى استخدام زر التحميل العادي بالأسفل.');
      }
    } catch (err) {
      console.error('Error sharing image file:', err?.message || String(err));
    }
  };

  const handleDownloadAsImageFromList = async (inv: any) => {
    try {
      setIsSharingImage(true);
      setSharingInvoiceId(inv.id);

      // Wait for React to mount the hidden preview element
      await new Promise((resolve) => setTimeout(resolve, 300));

      const element = document.getElementById('hidden-share-invoice-print') || sharingPrintRef.current;
      if (!element) {
        setIsSharingImage(false);
        setSharingInvoiceId(null);
        alert("حدث خطأ أثناء تحديد المستند في النظام.");
        return;
      }

      const canvas = await captureInvoiceCanvas(element);

      const blob = await canvasToBlobAsync(canvas, 'image/png');
      const blobUrl = URL.createObjectURL(blob);
      const isVoucher = !inv.isQuote && inv.items.length === 0 && inv.total === 0;
      const prefix = isVoucher ? 'سند_قبض_' : inv.isQuote ? 'quote_' : 'invoice_';
      const filename = `${prefix}${inv.invoiceNumber}.png`;

      setDownloadPreviewUrl(prev => {
        if (prev) URL.revokeObjectURL(prev);
        return blobUrl;
      });
      setDownloadPreviewFilename(filename);

      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      setIsSharingImage(false);
      setSharingInvoiceId(null);
    } catch (err: any) {
      console.error(err?.message || String(err));
      setIsSharingImage(false);
      setSharingInvoiceId(null);
      alert("حدث خطأ أثناء محاولة المعالجة وحفظ المستند كصورة: " + (err?.message || String(err)));
    }
  };

  const handleDownloadAsPdfFromList = async (inv: any) => {
    try {
      setIsSharingImage(true);
      setSharingInvoiceId(inv.id);

      // Wait for React to mount the hidden preview element
      await new Promise((resolve) => setTimeout(resolve, 300));

      const element = document.getElementById('hidden-share-invoice-print') || sharingPrintRef.current;
      if (!element) {
        setIsSharingImage(false);
        setSharingInvoiceId(null);
        alert("حدث خطأ أثناء تحديد المستند في النظام.");
        return;
      }

      const printTarget = (element.firstElementChild || element) as HTMLElement;
      const isVoucher = !inv.isQuote && inv.items.length === 0 && inv.total === 0;
      const prefix = isVoucher ? 'سند_قبض_' : inv.isQuote ? 'quote_' : 'invoice_';
      await generateInvoicePdf(printTarget, `${prefix}${inv.invoiceNumber}.pdf`);

      setIsSharingImage(false);
      setSharingInvoiceId(null);
    } catch (err: any) {
      console.error(err?.message || String(err));
      setIsSharingImage(false);
      setSharingInvoiceId(null);
      alert("حدث خطأ أثناء محاولة المعالجة وحفظ المستند كملف PDF: " + (err?.message || String(err)));
    }
  };

  const customerMap = useMemo(() => {
    const map = new Map<string, string>();
    customers.forEach(c => map.set(c.id, c.name));
    return map;
  }, [customers]);

  const inventoryMap = useMemo(() => {
    const map = new Map<string, any>();
    inventory.forEach(i => map.set(i.id, i));
    return map;
  }, [inventory]);

  const filteredInvoices = useMemo(() => {
    if (!searchTerm.trim()) return invoices;
    const lowerSearch = searchTerm.toLowerCase();
    return invoices.filter(inv => {
      const custName = (inv.isQuote && inv.customCustomerName) ? inv.customCustomerName : (customerMap.get(inv.customerId) || '');
      return inv.invoiceNumber.toLowerCase().includes(lowerSearch) || custName.toLowerCase().includes(lowerSearch);
    });
  }, [invoices, customerMap, searchTerm]);

  const visibleInvoices = useMemo(() => {
    return filteredInvoices.slice(0, visibleCount);
  }, [filteredInvoices, visibleCount]);

  useEffect(() => {
    setVisibleCount(50);
  }, [searchTerm]);

  const searchResults = useMemo(() => {
    if (!itemSearchText.trim()) return [];
    const term = itemSearchText.toLowerCase();
    
    // Auto-select if auto scanner is active and exact match with code
    if (autoScannerActive) {
       const exactMatch = inventory.find(i => i.code && i.code.toLowerCase() === term);
       if (exactMatch) {
         return [exactMatch];
       }
    }
    
    return inventory.filter(i => 
      (i.name && i.name.toLowerCase().includes(term)) || 
      (i.code && i.code.toLowerCase().includes(term)) ||
      (i.brand && i.brand.toLowerCase().includes(term))
    ).slice(0, 30);
  }, [itemSearchText, inventory, autoScannerActive]);

  useEffect(() => {
     if (autoScannerActive && searchResults.length === 1 && searchResults[0].code && searchResults[0].code.toLowerCase() === itemSearchText.trim().toLowerCase()) {
        const item = searchResults[0];
        setInvoiceItems(prev => {
          const existing = prev.find(i => i.inventoryId === item.id);
          if (existing) {
            return prev.map(i => i.inventoryId === item.id ? { ...i, qty: i.qty + 1 } : i);
          }
          return [...prev, { inventoryId: item.id, qty: 1, price: item.sellPrice }];
        });
        setItemSearchText('');
        
        setTimeout(() => {
           if (searchInputRef.current) {
             searchInputRef.current.focus();
           }
        }, 50);
     }
  }, [searchResults, autoScannerActive, itemSearchText]);

  const getInventoryItem = (id: string) => inventoryMap.get(id) || inventory.find(i => i.id === id);
  
  const subtotal = useMemo(() => {
    return invoiceItems.reduce((acc, item) => {
      return acc + (item.price * item.qty);
    }, 0);
  }, [invoiceItems]);
  
  const discountAmount = useMemo(() => {
    if (discountType === 'percentage') {
      return subtotal * (discountValue / 100);
    }
    return discountValue;
  }, [subtotal, discountType, discountValue]);

  const finalTotal = Math.max(0, subtotal - discountAmount);
  
  useEffect(() => {
    if (paymentMethod === 'cash') {
      setPaidAmount(finalTotal);
    } else if (paymentMethod === 'deferred') {
      setPaidAmount(0);
    }
  }, [paymentMethod, finalTotal]);

  useEffect(() => {
    if (printingInvoiceId && isPrintDirect) {
      const handleAfterPrint = () => {
        setPrintingInvoiceId(null);
        setIsPrintDirect(false);
      };
      window.addEventListener('afterprint', handleAfterPrint);
      
      const timer = setTimeout(() => {
        window.print();
      }, 500);
      
      return () => {
        window.removeEventListener('afterprint', handleAfterPrint);
        clearTimeout(timer);
      };
    }
  }, [printingInvoiceId, isPrintDirect]);

  useEffect(() => {
    setDownloadPreviewUrl(prev => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setDownloadPreviewFilename('');
  }, [printingInvoiceId]);

  const activeEditingInvoice = useMemo(
    () => (editingInvoiceId ? invoices.find(i => i.id === editingInvoiceId) || null : null),
    [editingInvoiceId, invoices]
  );

  const normalizeNameForMatch = (name: string) =>
    String(name || '')
      .replace(/\s*\/\s*/g, '/')
      .replace(/[أإآ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ى/g, 'ي')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();

  const handleSelectDocumentType = (nextIsQuote: boolean) => {
    if (nextIsQuote === isQuote) return;
    setIsQuote(nextIsQuote);

    if (!nextIsQuote) {
      // Converting Quote -> Sales Invoice:
      // 1) Synchronize customer selector so quote's customCustomerName is never hidden or misapplied
      const rawQuoteName = customerNameInput.trim();
      const isGenericQuotePlaceholder =
        !rawQuoteName || rawQuoteName === 'عميل نقدي/عرض سعر' || rawQuoteName === 'عميل نقدي';

      if (!selectedCustomerId) {
        if (!isGenericQuotePlaceholder) {
          const matchedCustomer = customers.find(
            c => normalizeNameForMatch(c.name) === normalizeNameForMatch(rawQuoteName)
          );
          if (matchedCustomer) {
            setSelectedCustomerId(matchedCustomer.id);
            setIsCustomCustomer(false);
            setCustomerNameInput(matchedCustomer.name);
            setCustomerPhoneInput(matchedCustomer.phone || '');
          } else {
            // Show the quote's customer name visibly in manual mode so user can confirm or pick a registered customer
            setSelectedCustomerId('');
            setIsCustomCustomer(true);
          }
        } else {
          setSelectedCustomerId('');
          setIsCustomCustomer(false);
          setCustomerNameInput('');
          setCustomerPhoneInput('');
        }
      }

      // 2) Ensure payment defaults to cash (not silent deferred debt from quote's paid=0)
      if (activeEditingInvoice?.isQuote) {
        const roundedTotal = Math.round((finalTotal + Number.EPSILON) * 100) / 100;
        setPaymentMethod('cash');
        setPaidAmount(roundedTotal);
      }
    } else {
      // Converting Sales Invoice -> Quote: keep customer's visible name in quote name input
      if (selectedCustomerId) {
        const c = customers.find(cust => cust.id === selectedCustomerId);
        if (c) {
          setCustomerNameInput(c.name);
        }
      }
    }
  };

  const handleEditClick = (invoiceId: string) => {
    const inv = invoices.find(i => i.id === invoiceId);
    if (!inv) return;
    
    setEditingInvoiceId(invoiceId);
    setIsQuote(inv.isQuote || false);
    setIsCustomCustomer(false);
    setInvoiceDate(toDateTimeLocalValue(inv.date));
    if (inv.isQuote && inv.customCustomerName) {
      setSelectedCustomerId('');
      setCustomerNameInput(inv.customCustomerName);
      setCustomerPhoneInput('');
    } else {
      const c = customers.find(c => c.id === inv.customerId);
      if (c) {
        setSelectedCustomerId(c.id);
        setCustomerNameInput(c.name);
        setCustomerPhoneInput(c.phone);
      } else {
        setSelectedCustomerId('');
        setCustomerNameInput('');
        setCustomerPhoneInput('');
      }
    }
    setInvoiceItems(inv.items.map(item => ({ inventoryId: item.itemId, qty: item.quantity, price: item.price })));
    setDiscountValue(inv.discountValue || 0);
    setDiscountType(inv.discountType || 'percentage');
    
    if (inv.isQuote) {
      // Quotes always have paid=0; prepare cash as safe default if converted to a sales invoice
      setPaymentMethod('cash');
      setPaidAmount(inv.total);
    } else if (inv.paid >= inv.total) {
      setPaymentMethod('cash');
      setPaidAmount(inv.paid);
    } else if (inv.paid === 0) {
      setPaymentMethod('deferred');
      setPaidAmount(0);
    } else {
      setPaymentMethod('partial');
      setPaidAmount(inv.paid);
    }
    
    setViewMode('create');
  };

  const handleDeleteClick = (invoiceId: string) => {
    setInvoiceToDelete(invoiceId);
  };

  const targetInvoiceToDelete = useMemo(() => {
    if (!invoiceToDelete) return null;
    return invoices.find(i => i.id === invoiceToDelete) || null;
  }, [invoiceToDelete, invoices]);

  const confirmDelete = async () => {
    if (!invoiceToDelete) return;
    setIsDeleting(true);
    try {
      await deleteInvoice(invoiceToDelete);
      setInvoiceToDelete(null);
    } catch (err: any) {
      console.error(err);
      alert('حدث خطأ أثناء حذف الفاتورة: ' + (err?.message || String(err)));
    } finally {
      setIsDeleting(false);
    }
  };

  const handleAddItem = (itemId: string) => {
    const item = getInventoryItem(itemId);
    if (!item) return;
    const existing = invoiceItems.find(i => i.inventoryId === itemId);
    if (existing) {
      setInvoiceItems(invoiceItems.map(i => i.inventoryId === itemId ? { ...i, qty: i.qty + 1 } : i));
    } else {
      setInvoiceItems([...invoiceItems, { inventoryId: itemId, qty: 1, price: item.sellPrice }]);
    }
    setItemSearchText('');
  };

  const handleCreateOrUpdateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingInvoice) return;
    
    if (invoiceItems.length === 0) {
      alert('الفاتورة فارغة. يرجى إضافة عناصر.');
      return;
    }

    const activeInvoice = editingInvoiceId ? invoices.find(i => i.id === editingInvoiceId) : null;

    if (!isQuote) {
      const requestedQtyMap = new Map<string, number>();
      invoiceItems.forEach(vItem => {
        requestedQtyMap.set(vItem.inventoryId, (requestedQtyMap.get(vItem.inventoryId) || 0) + vItem.qty);
      });

      const oldQtyMap = new Map<string, number>();
      if (activeInvoice && !activeInvoice.isQuote) {
        activeInvoice.items.forEach(oldItem => {
          oldQtyMap.set(oldItem.itemId, (oldQtyMap.get(oldItem.itemId) || 0) + oldItem.quantity);
        });
      }

      for (const [inventoryId, requestedQty] of requestedQtyMap.entries()) {
        const invItem = getInventoryItem(inventoryId);
        const oldQty = oldQtyMap.get(inventoryId) || 0;
        const available = invItem ? invItem.quantity + oldQty : 0;

        if (!invItem || available < requestedQty) {
          alert(`عذراً، الكمية المتوفرة من ${invItem?.name || ''} غير كافية (المتاح: ${available})`);
          return;
        }
      }
    }

    const roundedFinalTotal = Math.round((finalTotal + Number.EPSILON) * 100) / 100;
    let effectivePaid = 0;
    if (!isQuote) {
      if (paymentMethod === 'cash') {
        effectivePaid = roundedFinalTotal;
      } else if (paymentMethod === 'deferred') {
        effectivePaid = 0;
      } else {
        const numericPaid = Number.isFinite(paidAmount) ? paidAmount : 0;
        effectivePaid = Math.round((Math.min(Math.max(0, numericPaid), roundedFinalTotal) + Number.EPSILON) * 100) / 100;
      }
    }

    if (!isQuote) {
      const hasRegisteredSelection = !!selectedCustomerId;
      const hasManualCustomerName = isCustomCustomer && customerNameInput.trim().length > 0;
      if (!hasRegisteredSelection && !hasManualCustomerName && effectivePaid < roundedFinalTotal) {
        alert('يرجى اختيار عميل مسجل أو كتابة اسم العميل للفاتورة الآجلة أو الجزئية.');
        return;
      }
    }

    setIsSubmittingInvoice(true);
    try {
      let targetCustomerId = selectedCustomerId;
      let customCustomerName = '';

      if (isQuote) {
        customCustomerName = customerNameInput.trim() || 'عميل نقدي/عرض سعر';
        targetCustomerId = '';
      } else {
        // Only use manual customerNameInput when in manual mode; otherwise default unassigned cash sales to 'عميل نقدي'
        const finalCustName = isCustomCustomer
          ? (customerNameInput.trim() || 'عميل نقدي')
          : 'عميل نقدي';
        
        if (!targetCustomerId) {
          // Find if a customer with this name already exists (ignoring extra spaces/case)
          const existingCId = customers.find(
            c => normalizeNameForMatch(c.name) === normalizeNameForMatch(finalCustName)
          );
          if (existingCId) {
            targetCustomerId = existingCId.id;
          } else {
            // Create the customer automatically via AppDataContext
            try {
              const newCustId = await addCustomer({
                name: finalCustName,
                phone: isCustomCustomer ? customerPhoneInput.trim() : '',
                balance: 0,
                date: fromDateTimeLocalValue(invoiceDate)
              });
              targetCustomerId = newCustId;
            } catch (custErr) {
              console.warn('Auto customer creation completed locally:', custErr);
              targetCustomerId = `cust_${Date.now()}`;
            }
          }
        }
      }

      const mappedItems = invoiceItems.map(item => ({
        itemId: item.inventoryId,
        quantity: item.qty,
        price: item.price
      }));

      const isEdit = !!(editingInvoiceId && activeInvoice);
      const chosenIsoDate = fromDateTimeLocalValue(invoiceDate);
      const invoicePayload: any = {
        date: chosenIsoDate,
        customerId: targetCustomerId,
        items: mappedItems,
        total: roundedFinalTotal,
        paid: effectivePaid,
        discountType,
        discountValue,
        isQuote
      };

      if (isQuote && customCustomerName) {
        invoicePayload.customCustomerName = customCustomerName;
      }

      if (isEdit) {
        await updateInvoice(editingInvoiceId!, invoicePayload);
      } else {
        await createInvoice(invoicePayload);
      }

      const wasConvertedFromQuote = !!(isEdit && activeInvoice?.isQuote && !isQuote);
      alert(
        wasConvertedFromQuote
          ? 'تم تحويل عرض السعر إلى فاتورة مبيعات وتحديث حساب العميل والمخزون بنجاح!'
          : editingInvoiceId
          ? 'تم تحديث الفاتورة بنجاح!'
          : 'تم إصدار الفاتورة أو عرض السعر بنجاح!'
      );
      resetForm();
      setViewMode('list');
    } catch (err: any) {
      alert(err?.message || 'حدث خطأ غير متوقع أثناء معالجة الفاتورة.');
    } finally {
      setIsSubmittingInvoice(false);
    }
  };

  const resetForm = () => {
    setEditingInvoiceId(null);
    setIsQuote(false);
    setInvoiceDate(toDateTimeLocalValue());
    setSelectedCustomerId('');
    setCustomerNameInput('');
    setIsCustomCustomer(false);
    setCustomerPhoneInput('');
    setInvoiceItems([]);
    setDiscountValue(0);
    setPaymentMethod('cash');
    setPaidAmount(0);
    setItemSearchText('');
  };

  if (printingInvoice) {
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
            طباعة {printingInvoice.isQuote ? 'عرض السعر' : (printingInvoice.items.length === 0 && printingInvoice.total === 0) ? 'سند القبض' : 'الفاتورة'}
          </button>
          <button 
            onClick={downloadAsImage}
            disabled={isSharingImage}
            className="px-4 sm:px-5 py-2.5 bg-[#0F9D6E] text-white rounded-xl text-sm font-bold hover:bg-[#0D855C] flex items-center gap-2 cursor-pointer shadow-sm disabled:opacity-75 disabled:cursor-wait transition-colors whitespace-nowrap"
          >
            {isSharingImage ? <Loader2 className="w-4 h-4 sm:w-5 sm:h-5 animate-spin" /> : <Download className="w-4 h-4 sm:w-5 sm:h-5" />}
            {isSharingImage ? 'جاري المعالجة...' : 'تحميل كصورة'}
          </button>
          <button 
            onClick={downloadAsPdf}
            disabled={isSharingImage}
            className="px-4 sm:px-5 py-2.5 bg-[#EF4444] text-white rounded-xl text-sm font-bold hover:bg-[#DC2626] flex items-center gap-2 cursor-pointer shadow-sm disabled:opacity-75 disabled:cursor-wait transition-colors whitespace-nowrap"
          >
            {isSharingImage ? <Loader2 className="w-4 h-4 sm:w-5 sm:h-5 animate-spin" /> : <FileText className="w-4 h-4 sm:w-5 sm:h-5" />}
            {isSharingImage ? 'جاري المعالجة...' : 'تحميل PDF'}
          </button>
          {downloadPreviewUrl && (
            <button 
              onClick={handleMobileShare}
              className="px-4 sm:px-5 py-2.5 bg-[#FAB55A] text-[#0A041A] rounded-xl text-sm font-bold hover:bg-[#F2A541] flex items-center gap-2 cursor-pointer shadow-sm transition-colors whitespace-nowrap"
            >
              <Share2 className="w-4 h-4 sm:w-5 sm:h-5" />
              مشاركة
            </button>
          )}
          <button 
            onClick={() => setPrintingInvoiceId(null)}
            className="px-4 sm:px-5 py-2.5 bg-[#F5F8FF] dark:bg-[#181429] text-[#0A041A] dark:text-[#F4F7FF] border border-[#E1EAF8] dark:border-[#2E284A] rounded-xl text-sm font-bold hover:bg-[#EEF4FE] dark:hover:bg-[#25203B] cursor-pointer transition-colors whitespace-nowrap"
          >
            عودة
          </button>
        </div>
        <div id="invoice-print-area" className="p-2 sm:p-8 flex justify-start sm:justify-center overflow-x-auto print:p-0 print:overflow-visible" ref={printRef}>
          <InvoicePrint 
            invoice={printingInvoice} 
            customer={printingCustomer} 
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
      <div className="space-y-6 print:hidden">
        {/* Top Toggle Bar */}
        <div className="flex flex-col sm:flex-row gap-2 sm:gap-3 p-1.5 sm:p-2 bg-white dark:bg-[#110E1E] rounded-2xl border border-[#E1EAF8] dark:border-[#25203B] shadow-xs">
          <button 
            onClick={() => { resetForm(); setViewMode('create'); }}
            className={`flex-1 py-2.5 sm:py-3 px-4 sm:px-6 rounded-xl font-bold transition-all flex items-center justify-center gap-2 cursor-pointer ${viewMode === 'create' ? 'bg-[#5496FA] text-white shadow-sm shadow-[#5496FA]/25' : 'text-[#47516B] dark:text-[#A1ABCA] hover:bg-[#F5F8FF] dark:hover:bg-[#181429] bg-transparent border-none'}`}
          >
            <FileText className="w-4 h-4 sm:w-5 sm:h-5" />
            <span>إنشاء فاتورة بيع جديدة</span>
          </button>
          <button 
            onClick={() => setViewMode('list')}
            className={`flex-1 py-2.5 sm:py-3 px-4 sm:px-6 rounded-xl font-bold transition-all flex items-center justify-center gap-2 cursor-pointer ${viewMode === 'list' ? 'bg-[#5496FA] text-white shadow-sm shadow-[#5496FA]/25' : 'text-[#47516B] dark:text-[#A1ABCA] hover:bg-[#F5F8FF] dark:hover:bg-[#181429] bg-transparent border-none'}`}
          >
            <List className="w-4 h-4 sm:w-5 sm:h-5" />
            <span>سجل المبيعات وقائمة الفواتير</span>
          </button>
        </div>

        {viewMode === 'create' && (
          <form onSubmit={handleCreateOrUpdateInvoice} className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
            
            {/* Account & Payment Column */}
            <div className="bg-white dark:bg-[#110E1E] rounded-2xl shadow-sm border border-[#E1EAF8] dark:border-[#25203B] p-5 sm:p-6 flex flex-col h-fit lg:sticky lg:top-20 order-2 lg:order-1">
               <div className="flex items-center gap-2.5 mb-5 text-[#0A041A] dark:text-[#F4F7FF] pb-4 border-b border-[#E1EAF8] dark:border-[#25203B]">
                  <div className="w-9 h-9 rounded-xl bg-[#EEF4FE] dark:bg-[#181429] text-[#2E74E8] dark:text-[#5496FA] flex items-center justify-center shrink-0">
                    <Receipt className="w-5 h-5" />
                  </div>
                  <h3 className="font-extrabold text-base sm:text-lg">الحساب وإتمام الدفعية</h3>
               </div>

               <div className="space-y-4">
                  {/* Document Type */}
                  <div className="space-y-1.5 mb-2">
                    <label className="text-xs font-bold text-[#47516B] dark:text-[#A1ABCA] block">نوع الفاتورة أو المستند</label>
                    <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#F5F8FF] dark:bg-[#181429] rounded-xl border border-[#E1EAF8] dark:border-[#2E284A]">
                      <button
                        type="button"
                        onClick={() => handleSelectDocumentType(false)}
                        className={`py-2 px-2 sm:px-3 text-xs font-bold rounded-lg transition-all border-none cursor-pointer text-center truncate ${!isQuote ? 'bg-[#0A041A] dark:bg-[#5496FA] text-white shadow-sm' : 'bg-transparent text-[#78839E] dark:text-[#A1ABCA] hover:text-[#0A041A] dark:hover:text-white'}`}
                      >
                        فاتورة مبيعات
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectDocumentType(true)}
                        className={`py-2 px-2 sm:px-3 text-xs font-bold rounded-lg transition-all border-none cursor-pointer text-center truncate ${isQuote ? 'bg-[#FAB55A] text-[#0A041A] shadow-sm' : 'bg-transparent text-[#78839E] dark:text-[#A1ABCA] hover:text-[#0A041A] dark:hover:text-white'}`}
                      >
                        عرض سعر
                      </button>
                    </div>
                  </div>

                  {/* Invoice Date & Time */}
                  <DateTimeField
                    label={isQuote ? 'تاريخ ووقت عرض السعر' : 'تاريخ ووقت الفاتورة'}
                    value={invoiceDate}
                    onChange={setInvoiceDate}
                    required
                  />

                  <div className="space-y-1.5">
                    <label className="text-xs sm:text-sm font-bold text-[#47516B] dark:text-[#A1ABCA] block">اسم العميل</label>
                    {isQuote ? (
                      <input 
                        type="text"
                        placeholder="اكتب اسم العميل يدوياً..."
                        value={customerNameInput}
                        onChange={e => setCustomerNameInput(e.target.value)}
                        className="w-full border border-[#D4E1F5] dark:border-[#2E284A] rounded-xl px-3.5 py-2.5 text-sm focus:ring-2 focus:ring-[#FAB55A]/35 focus:border-[#FAB55A] focus:outline-none bg-white dark:bg-[#181429] text-[#0A041A] dark:text-[#F4F7FF] font-bold text-right"
                        required
                      />
                    ) : (
                      <div className="flex flex-col gap-2">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 min-w-0">
                            {isCustomCustomer ? (
                              <input 
                                type="text"
                                placeholder="اكتب اسم العميل يدوياً..."
                                value={customerNameInput}
                                onChange={e => setCustomerNameInput(e.target.value)}
                                className="w-full border border-[#D4E1F5] dark:border-[#2E284A] rounded-xl px-3.5 py-2.5 text-sm focus:ring-2 focus:ring-[#5496FA]/25 focus:border-[#5496FA] focus:outline-none bg-white dark:bg-[#181429] text-[#0A041A] dark:text-[#F4F7FF] font-bold text-right"
                                required
                              />
                            ) : (
                              <select 
                                value={selectedCustomerId}
                                onChange={e => {
                                  setSelectedCustomerId(e.target.value);
                                  const c = customers.find(c => c.id === e.target.value);
                                  if (c) {
                                    setCustomerNameInput(c.name);
                                    setCustomerPhoneInput(c.phone);
                                  } else {
                                    setCustomerNameInput('');
                                    setCustomerPhoneInput('');
                                  }
                                }}
                                className="w-full border border-[#D4E1F5] dark:border-[#2E284A] rounded-xl px-3.5 py-2.5 text-sm focus:ring-2 focus:ring-[#5496FA]/25 focus:border-[#5496FA] focus:outline-none bg-white dark:bg-[#181429] text-[#0A041A] dark:text-[#F4F7FF] truncate"
                              >
                                <option value="">اختيار عميل مسجل...</option>
                                {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                              </select>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setIsCustomCustomer(!isCustomCustomer);
                              setSelectedCustomerId('');
                              setCustomerNameInput('');
                              setCustomerPhoneInput('');
                            }}
                            className="shrink-0 px-3 py-2.5 bg-[#EEF4FE] dark:bg-[#181429] border border-[#D4E1F5] dark:border-[#2E284A] rounded-xl text-xs font-bold text-[#0A041A] dark:text-[#F4F7FF] hover:bg-[#E1EAF8] dark:hover:bg-[#25203B] whitespace-nowrap cursor-pointer transition-colors"
                          >
                            {isCustomCustomer ? 'اختر مسجل' : 'كتابة يدوي'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                  
                  <div className="space-y-1.5">
                    <label className="text-xs sm:text-sm font-bold text-[#47516B] dark:text-[#A1ABCA] block">رقم الهاتف (جوال)</label>
                    {isQuote || isCustomCustomer ? (
                      <input 
                        type="text" 
                        placeholder="مثال: 055xxxxxxx" 
                        value={customerPhoneInput} 
                        onChange={e => setCustomerPhoneInput(e.target.value)}
                        className="w-full border border-[#D4E1F5] dark:border-[#2E284A] rounded-xl px-3.5 py-2.5 text-sm focus:ring-2 focus:ring-[#5496FA]/25 focus:border-[#5496FA] focus:outline-none bg-white dark:bg-[#181429] text-[#0A041A] dark:text-[#F4F7FF] tabular-nums" dir="ltr"
                      />
                    ) : (
                      <input 
                        type="text" placeholder="مثال: 055xxxxxxx" value={customerPhoneInput} readOnly
                        className="w-full border border-[#E1EAF8] dark:border-[#25203B] rounded-xl px-3.5 py-2.5 text-sm bg-[#F5F8FF] dark:bg-[#181429]/70 text-[#47516B] dark:text-[#A1ABCA] tabular-nums" dir="ltr"
                      />
                    )}
                  </div>

                  <div className="pt-4 border-t border-[#E1EAF8] dark:border-[#25203B]">
                    <div className="flex justify-between items-center mb-3">
                      <span className="font-bold text-sm text-[#47516B] dark:text-[#A1ABCA]">المجموع الأولي:</span>
                      <span className="font-extrabold text-lg text-[#0A041A] dark:text-[#F4F7FF] tabular-nums">
                        {subtotal.toLocaleString()} <span className="text-xs font-semibold text-[#78839E] dark:text-[#7781A3]">ج.م</span>
                      </span>
                    </div>

                    <div className="flex items-center justify-between mb-4 gap-2">
                       <span className="font-bold text-[#47516B] dark:text-[#A1ABCA] text-sm shrink-0">تطبيق خصم:</span>
                       <div className="flex w-full max-w-[190px]">
                         <input 
                           type="number" min="0" step="any" value={discountValue} onChange={e => setDiscountValue(Number(e.target.value))}
                           className="w-full min-w-0 border border-l-0 border-[#D4E1F5] dark:border-[#2E284A] bg-white dark:bg-[#181429] text-[#0A041A] dark:text-[#F4F7FF] rounded-r-xl px-3 py-1.5 text-sm font-bold focus:outline-none focus:border-[#5496FA] tabular-nums"
                         />
                         <select 
                           value={discountType} onChange={e => setDiscountType(e.target.value as "percentage" | "fixed")}
                           className="border border-[#D4E1F5] dark:border-[#2E284A] rounded-l-xl px-2 py-1.5 text-xs bg-[#F5F8FF] dark:bg-[#181429] text-[#0A041A] dark:text-[#F4F7FF] font-bold focus:outline-none shrink-0"
                         >
                           <option value="percentage">% نسبة</option>
                           <option value="fixed">ثابت</option>
                         </select>
                       </div>
                    </div>

                    {discountAmount > 0 && (
                      <div className="flex justify-between items-center mb-2 px-3 py-2 text-[#EF4444] font-bold text-xs sm:text-sm bg-[#EF4444]/10 rounded-xl border border-[#EF4444]/20">
                        <span className="flex items-center gap-1.5">
                          <span>المبلغ المخصوم</span>
                          <span className="text-[11px] bg-[#EF4444]/15 text-[#EF4444] px-1.5 py-0.5 rounded-md tabular-nums">
                            ({discountType === 'percentage' ? `${discountValue}%` : 'ثابت'})
                          </span>
                        </span>
                        <span className="tabular-nums" dir="ltr">-{discountAmount.toLocaleString()} ج.م</span>
                      </div>
                    )}

                    <div className="flex justify-between items-center mt-5 pt-4 border-t border-[#E1EAF8] dark:border-[#25203B]">
                      <span className="font-extrabold text-[#0A041A] dark:text-[#F4F7FF] text-base sm:text-lg">الإجمالي النهائي:</span>
                      <span className="font-extrabold text-xl sm:text-2xl text-[#2E74E8] dark:text-[#5496FA] tabular-nums">
                        {finalTotal.toLocaleString()} <span className="text-xs sm:text-sm font-bold text-[#78839E] dark:text-[#7781A3]">ج.م</span>
                      </span>
                    </div>
                  </div>

                  {!isQuote ? (
                    <div className="pt-4 space-y-3 border-t border-[#E1EAF8] dark:border-[#25203B]">
                      <label className="text-xs sm:text-sm font-bold text-[#47516B] dark:text-[#A1ABCA] block">طريقة الدفع للفاتورة:</label>
                      <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                        <button type="button" onClick={() => setPaymentMethod('cash')} className={`py-2.5 px-1.5 rounded-xl font-bold text-xs border-none cursor-pointer truncate transition-colors ${paymentMethod === 'cash' ? 'bg-[#0F9D6E] text-white shadow-xs' : 'bg-[#F5F8FF] dark:bg-[#181429] text-[#47516B] dark:text-[#A1ABCA] hover:bg-[#EEF4FE] dark:hover:bg-[#25203B]'}`}>نقدي كاش</button>
                        <button type="button" onClick={() => setPaymentMethod('deferred')} className={`py-2.5 px-1.5 rounded-xl font-bold text-xs border-none cursor-pointer truncate transition-colors ${paymentMethod === 'deferred' ? 'bg-[#EF4444] text-white shadow-xs' : 'bg-[#F5F8FF] dark:bg-[#181429] text-[#47516B] dark:text-[#A1ABCA] hover:bg-[#EEF4FE] dark:hover:bg-[#25203B]'}`}>آجل بالكامل</button>
                        <button type="button" onClick={() => setPaymentMethod('partial')} className={`py-2.5 px-1.5 rounded-xl font-bold text-xs border-none cursor-pointer truncate transition-colors ${paymentMethod === 'partial' ? 'bg-[#FAB55A] text-[#0A041A] shadow-xs' : 'bg-[#F5F8FF] dark:bg-[#181429] text-[#47516B] dark:text-[#A1ABCA] hover:bg-[#EEF4FE] dark:hover:bg-[#25203B]'}`}>جزئي / عربون</button>
                      </div>

                      {paymentMethod === 'partial' && (
                        <div className="mt-2">
                          <label className="text-xs font-bold text-[#47516B] dark:text-[#A1ABCA] block mb-1.5">المبلغ المدفوع (المحصل الآن)</label>
                          <input 
                             type="number" min="0" step="any" max={finalTotal} required
                             value={paidAmount} onChange={e => setPaidAmount(Number(e.target.value))}
                             className="w-full border border-[#D4E1F5] dark:border-[#2E284A] bg-white dark:bg-[#181429] text-[#0A041A] dark:text-[#F4F7FF] rounded-xl px-3.5 py-2.5 text-sm font-bold focus:ring-2 focus:ring-[#5496FA]/25 focus:border-[#5496FA] focus:outline-none tabular-nums"
                           />
                        </div>
                      )}

                      {activeEditingInvoice?.isQuote && (
                        <div className="mt-2 px-3.5 py-2.5 bg-[#EEF4FE] dark:bg-[#5496FA]/12 text-[#0A041A] dark:text-[#DDEAFF] border border-[#5496FA]/35 rounded-xl text-xs font-semibold leading-relaxed">
                          <strong>تحويل عرض السعر إلى فاتورة:</strong> سيتم خصم الكميات من المخزون وتحديث رصيد العميل المختار حسب طريقة الدفع المحددة أعلاه.
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="pt-3 px-4 py-3 bg-[#FAB55A]/15 text-[#0A041A] dark:text-[#FAB55A] border border-[#FAB55A]/40 rounded-xl text-xs font-semibold leading-relaxed">
                      <strong>تنبيه عرض السعر:</strong> لن يتم خصم السلع من المخزون، ولن يتم تسجيل أي ديون أو معاملات مالية باسم العميل. هذا المستند مخصص كعرض سعر ورقي فقط.
                    </div>
                  )}

                  <div className="pt-3">
                     <button type="submit" disabled={isSubmittingInvoice} className={`w-full py-3.5 sm:py-4 rounded-xl font-extrabold flex items-center justify-center gap-2 transition-all cursor-pointer border-none shadow-sm disabled:opacity-65 disabled:cursor-wait ${isQuote ? 'bg-[#FAB55A] hover:bg-[#F2A541] text-[#0A041A]' : 'bg-[#5496FA] hover:bg-[#3B82F6] text-white shadow-[#5496FA]/25'}`}>
                       <Save className="w-5 h-5" />
                       {isSubmittingInvoice
                         ? 'جاري الحفظ...'
                         : isQuote
                         ? (editingInvoiceId ? 'حفظ عرض السعر المعدّل' : 'إصدار عرض السعر وتأكيد')
                         : activeEditingInvoice?.isQuote
                         ? 'تحويل إلى فاتورة مبيعات وحفظ'
                         : (editingInvoiceId ? 'حفظ التعديلات' : 'إصدار الفاتورة وتأكيد')}
                     </button>
                  </div>
               </div>
            </div>

            {/* Right Column: Items */}
            <div className="lg:col-span-2 space-y-6 order-1 lg:order-2">
               
               {/* Search Box */}
               <div className="bg-white dark:bg-[#110E1E] rounded-2xl shadow-sm border border-[#E1EAF8] dark:border-[#25203B] p-5 sm:p-6">
                  <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3 mb-5">
                    <h3 className="font-extrabold text-base sm:text-lg text-[#0A041A] dark:text-[#F4F7FF]">إضافة السلع بالاسم أو الباركود</h3>
                    <div className="flex flex-wrap items-center gap-2">
                       <button
                         type="button"
                         onClick={() => setShowDetailsAndPrices(!showDetailsAndPrices)}
                         className={`px-3 py-1.5 rounded-xl border text-xs sm:text-sm font-bold cursor-pointer transition-colors ${showDetailsAndPrices ? 'bg-[#EEF4FE] dark:bg-[#181429] text-[#0A041A] dark:text-[#F4F7FF] border-[#D4E1F5] dark:border-[#2E284A]' : 'bg-white dark:bg-[#110E1E] text-[#78839E] dark:text-[#7781A3] border-[#E1EAF8] dark:border-[#25203B]'}`}
                       >
                         عرض التفاصيل والأسعار
                       </button>
                       <button
                         type="button"
                         onClick={() => setAutoScannerActive(!autoScannerActive)}
                         className={`px-3 py-1.5 rounded-xl border text-xs sm:text-sm font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${autoScannerActive ? 'bg-[#EEF4FE] dark:bg-[#181429] text-[#2E74E8] dark:text-[#5496FA] border-[#5496FA]/35' : 'bg-white dark:bg-[#110E1E] text-[#78839E] dark:text-[#7781A3] border-[#E1EAF8] dark:border-[#25203B]'}`}
                       >
                         <Barcode className="w-3.5 h-3.5" />
                         <span>القارئ الآلي {autoScannerActive ? 'نشط' : 'متوقف'}</span>
                       </button>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-3">
                     <button
                       type="button"
                       onClick={() => searchInputRef.current?.focus()}
                       className="shrink-0 px-4 py-2.5 sm:py-3 bg-[#0A041A] dark:bg-[#5496FA] text-white rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-pointer border-none hover:bg-[#1C1730] dark:hover:bg-[#3B82F6] transition-colors"
                     >
                       <Barcode className="w-4 h-4 sm:w-5 sm:h-5 text-[#FAB55A] dark:text-white" />
                       <span>توجيه قارئ الباركود</span>
                     </button>
                     <div className="relative flex-1">
                       <div className="absolute inset-y-0 right-3.5 flex items-center pointer-events-none text-[#78839E]">
                         <Search className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
                       </div>
                       <input
                         ref={searchInputRef}
                         type="text"
                         value={itemSearchText}
                         onChange={(e) => setItemSearchText(e.target.value)}
                         className="block w-full border border-[#D4E1F5] dark:border-[#2E284A] bg-white dark:bg-[#181429] text-[#0A041A] dark:text-[#F4F7FF] rounded-xl pr-10 sm:pr-12 pl-4 py-2.5 sm:py-3 text-xs sm:text-sm focus:ring-2 focus:ring-[#5496FA]/25 focus:border-[#5496FA] focus:outline-none placeholder:text-[#78839E]"
                         placeholder="ابحث بمسح الباركود، أدخل الرقم أو اسم القطعة..."
                       />
                       
                       {/* Search Results Dropdown */}
                       {itemSearchText && searchResults.length > 0 && (
                         <div className="absolute top-full right-0 left-0 mt-2 bg-white dark:bg-[#181429] rounded-xl shadow-xl border border-[#E1EAF8] dark:border-[#2E284A] z-20 max-h-60 overflow-y-auto">
                           {searchResults.map(item => (
                             <button
                               key={item.id} type="button"
                               onClick={() => handleAddItem(item.id)}
                               className="w-full text-right px-4 py-3 border-b border-[#E1EAF8] dark:border-[#25203B] last:border-0 hover:bg-[#F5F8FF] dark:hover:bg-[#25203B] flex justify-between items-center cursor-pointer bg-transparent transition-colors"
                             >
                               <div>
                                 <p className="font-bold text-[#0A041A] dark:text-[#F4F7FF]">{item.name}</p>
                                 {showDetailsAndPrices && <p className="text-xs text-[#78839E] dark:text-[#A1ABCA] tabular-nums">كود: {item.code} | متاح: {item.quantity}</p>}
                               </div>
                               {showDetailsAndPrices && <span className="font-extrabold text-[#2E74E8] dark:text-[#5496FA] tabular-nums">{item.sellPrice.toLocaleString()} ج.م</span>}
                             </button>
                           ))}
                         </div>
                       )}
                       {itemSearchText && searchResults.length === 0 && (
                         <div className="absolute top-full right-0 left-0 mt-2 bg-white dark:bg-[#181429] rounded-xl shadow-xl border border-[#E1EAF8] dark:border-[#2E284A] z-20 p-4 text-center text-[#78839E] dark:text-[#A1ABCA] text-sm">
                           لا توجد نتائج مطابقة
                         </div>
                       )}
                     </div>
                  </div>
               </div>

               {/* Invoice Items List */}
               <div className="bg-white dark:bg-[#110E1E] rounded-2xl shadow-sm border border-[#E1EAF8] dark:border-[#25203B] p-5 sm:p-6 min-h-[300px] sm:min-h-[400px]">
                 <h3 className="font-extrabold text-base sm:text-lg text-[#0A041A] dark:text-[#F4F7FF] mb-5 border-b border-[#E1EAF8] dark:border-[#25203B] pb-3.5">مكونات الفاتورة الحالية</h3>
                 
                 {invoiceItems.length === 0 ? (
                   <div className="flex flex-col items-center justify-center h-48 sm:h-64 text-[#78839E] dark:text-[#7781A3]">
                     <Receipt className="w-12 h-12 sm:w-14 sm:h-14 mb-3 opacity-25 text-[#2E74E8] dark:text-[#5496FA]" />
                     <p className="font-bold text-xs sm:text-sm text-center">الفاتورة فارغة حالياً. ابحث عن منتج بالأعلى وأضفه.</p>
                   </div>
                 ) : (
                   <div className="overflow-x-auto">
                     <table className="w-full text-right text-xs sm:text-sm">
                        <thead className="bg-[#EEF4FE]/70 dark:bg-[#181429] text-[#47516B] dark:text-[#A1ABCA]">
                          <tr>
                            <th className="py-3 px-3 sm:px-4 font-bold rounded-r-xl">اسم المنتج / الصنف</th>
                            {showDetailsAndPrices && <th className="py-3 px-2 sm:px-4 font-bold w-24 sm:w-32">السعر (ج.م)</th>}
                            <th className="py-3 px-2 sm:px-4 font-bold w-32 sm:w-36 text-center">الكمية</th>
                            {showDetailsAndPrices && <th className="py-3 px-2 sm:px-4 font-bold w-24 sm:w-32">الإجمالي (ج.م)</th>}
                            <th className="py-3 px-2 sm:px-4 w-12 sm:w-16 rounded-l-xl"></th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E1EAF8] dark:divide-[#25203B]">
                          {invoiceItems.map((item, idx) => {
                            const invItem = getInventoryItem(item.inventoryId);
                            if (!invItem) return null;
                            const qtyTotal = item.price * item.qty;
                            return (
                              <tr key={idx} className="hover:bg-[#F5F8FF]/70 dark:hover:bg-[#181429]/60 transition-colors">
                                <td className="py-3 px-3 sm:px-4">
                                  <p className="font-bold text-[#0A041A] dark:text-[#F4F7FF]">{invItem.name}</p>
                                  {showDetailsAndPrices && <p className="text-xs text-[#78839E] dark:text-[#7781A3] tabular-nums">كود: {invItem.code}</p>}
                                </td>
                                {showDetailsAndPrices && (
                                  <td className="py-3 px-2 sm:px-4">
                                    <input 
                                      type="number" min="0" step="any" required
                                      value={item.price}
                                      onChange={e => {
                                        const val = Number(e.target.value);
                                        if (val >= 0) {
                                          const newItems = [...invoiceItems];
                                          newItems[idx].price = val;
                                          setInvoiceItems(newItems);
                                        }
                                      }}
                                      className="w-24 border border-[#D4E1F5] dark:border-[#2E284A] bg-white dark:bg-[#181429] text-[#0A041A] dark:text-[#F4F7FF] rounded-lg px-2 py-1.5 text-center font-bold focus:ring-2 focus:ring-[#5496FA]/25 focus:border-[#5496FA] focus:outline-none tabular-nums"
                                    />
                                  </td>
                                )}
                                <td className="py-3 px-2 sm:px-4 text-center">
                                  <div className="inline-flex items-center justify-center rounded-xl border border-[#D4E1F5] dark:border-[#2E284A] bg-white dark:bg-[#181429] overflow-hidden shadow-2xs">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setInvoiceItems(prev =>
                                          prev.map((it, i) => i === idx ? { ...it, qty: it.qty + 1 } : it)
                                        );
                                      }}
                                      aria-label="زيادة الكمية"
                                      title="زيادة الكمية"
                                      className="w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center bg-[#EEF4FE] dark:bg-[#221D3A] text-[#2E74E8] dark:text-[#5496FA] hover:bg-[#5496FA] hover:text-white active:scale-95 transition-colors cursor-pointer border-none shrink-0"
                                    >
                                      <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                                    </button>
                                    <input 
                                      type="number" min="1" required
                                      value={item.qty}
                                      onChange={e => {
                                        const val = Number(e.target.value);
                                        if (val > 0) {
                                          setInvoiceItems(prev =>
                                            prev.map((it, i) => i === idx ? { ...it, qty: val } : it)
                                          );
                                        }
                                      }}
                                      className="w-12 sm:w-14 h-8 sm:h-9 bg-transparent text-[#0A041A] dark:text-[#F4F7FF] text-center font-extrabold text-xs sm:text-sm focus:outline-none tabular-nums border-x border-[#E1EAF8] dark:border-[#2E284A] [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                    />
                                    <button
                                      type="button"
                                      disabled={item.qty <= 1}
                                      onClick={() => {
                                        if (item.qty <= 1) return;
                                        setInvoiceItems(prev =>
                                          prev.map((it, i) => i === idx ? { ...it, qty: Math.max(1, it.qty - 1) } : it)
                                        );
                                      }}
                                      aria-label="إنقاص الكمية"
                                      title="إنقاص الكمية"
                                      className="w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center bg-[#F5F8FF] dark:bg-[#1E1934] text-[#47516B] dark:text-[#A1ABCA] hover:bg-[#EF4444]/12 hover:text-[#EF4444] active:scale-95 disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:bg-[#F5F8FF] dark:disabled:hover:bg-[#1E1934] disabled:hover:text-[#47516B] transition-colors cursor-pointer border-none shrink-0"
                                    >
                                      <Minus className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                                    </button>
                                  </div>
                                </td>
                                {showDetailsAndPrices && <td className="py-3 px-2 sm:px-4 font-extrabold text-[#2E74E8] dark:text-[#5496FA] tabular-nums">{qtyTotal.toLocaleString()}</td>}
                                <td className="py-3 px-2 sm:px-4 text-center">
                                  <button
                                    type="button" 
                                    onClick={() => {
                                      const newItems = [...invoiceItems];
                                      newItems.splice(idx, 1);
                                      setInvoiceItems(newItems);
                                    }}
                                    className="p-2 text-[#EF4444] hover:bg-[#EF4444]/10 rounded-lg transition-colors cursor-pointer border-none bg-transparent"
                                  >
                                    <Trash2 className="w-4 h-4 sm:w-5 sm:h-5" />
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </form>
          )}

        {/* List View */}
        {viewMode === 'list' && (
          <div className="bg-white dark:bg-[#110E1E] rounded-2xl border border-[#E1EAF8] dark:border-[#25203B] shadow-sm flex flex-col overflow-hidden">
            <div className="p-5 border-b border-[#E1EAF8] dark:border-[#25203B] flex flex-col sm:flex-row gap-4 justify-between items-center">
              <div className="relative w-full sm:max-w-md">
                <div className="absolute inset-y-0 right-3.5 flex items-center pointer-events-none text-[#78839E]">
                  <Search className="h-4 w-4" aria-hidden="true" />
                </div>
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="block w-full bg-[#F5F8FF] dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#2E284A] text-[#0A041A] dark:text-[#F4F7FF] rounded-xl pr-10 pl-4 py-2.5 text-sm focus:ring-2 focus:ring-[#5496FA]/25 focus:border-[#5496FA] focus:outline-none placeholder:text-[#78839E]"
                  placeholder="بحث برقم الفاتورة أو العميل..."
                />
              </div>
            </div>

            {/* Mobile View: Invoice Cards */}
            <div className="block md:hidden px-3 py-3 space-y-3">
              {filteredInvoices.length === 0 ? (
                <div className="text-center py-8 text-[#78839E] dark:text-[#7781A3] font-semibold">
                  لا توجد فواتير سابقة مسجلة
                </div>
              ) : (
                visibleInvoices.map((inv) => {
                  const mappedName = customerMap.get(inv.customerId);
                  const isPaymentVoucher = !inv.isQuote && inv.items.length === 0 && inv.total === 0;
                  const isFullyPaid = inv.paid >= inv.total;
                  const customerName = inv.isQuote && inv.customCustomerName ? inv.customCustomerName : (mappedName || 'عميل نقدي');
                  const remaining = Math.max(0, inv.total - inv.paid);

                  return (
                    <div 
                      key={inv.id}
                      className="bg-[#F5F8FF] dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#2E284A] rounded-2xl p-4 space-y-3"
                    >
                      <div className="flex justify-between items-start gap-2">
                        <div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span dir="ltr" className="inline-block tabular-nums font-mono font-extrabold text-xs text-[#2E74E8] dark:text-[#5496FA] bg-[#EEF4FE] dark:bg-[#110E1E] border border-[#5496FA]/25 px-2.5 py-0.5 rounded-lg whitespace-nowrap">
                              #{inv.invoiceNumber}
                            </span>
                            {isPaymentVoucher ? (
                              <span className="text-[11px] bg-[#EEF4FE] dark:bg-[#5496FA]/15 text-[#2E74E8] dark:text-[#5496FA] px-2.5 py-0.5 rounded-lg font-bold border border-[#5496FA]/30 whitespace-nowrap">
                                سند قبض
                              </span>
                            ) : inv.isQuote ? (
                              <span className="text-[11px] bg-[#FAB55A]/20 text-[#0A041A] dark:text-[#FAB55A] px-2.5 py-0.5 rounded-lg font-bold border border-[#FAB55A]/40 whitespace-nowrap">
                                عرض سعر
                              </span>
                            ) : isFullyPaid ? (
                              <span className="text-[11px] bg-[#0F9D6E]/12 text-[#0F9D6E] px-2.5 py-0.5 rounded-lg font-bold whitespace-nowrap">
                                مدفوعة بالكامل
                              </span>
                            ) : inv.paid > 0 ? (
                              <span className="text-[11px] bg-[#FAB55A]/20 text-[#0A041A] dark:text-[#FAB55A] px-2.5 py-0.5 rounded-lg font-bold whitespace-nowrap">
                                مدفوعة جزئياً
                              </span>
                            ) : (
                              <span className="text-[11px] bg-[#EF4444]/12 text-[#EF4444] px-2.5 py-0.5 rounded-lg font-bold whitespace-nowrap">
                                آجل بالكامل
                              </span>
                            )}
                          </div>
                          <h4 className="font-bold text-[#0A041A] dark:text-[#F4F7FF] text-base mt-1.5">
                            {customerName}
                          </h4>
                          <p className="text-xs text-[#78839E] dark:text-[#A1ABCA] mt-0.5 tabular-nums">
                            {formatArabicDateTime(inv.date)}
                          </p>
                        </div>

                        <div className="text-left shrink-0">
                          <span className="block text-[10px] text-[#78839E] dark:text-[#A1ABCA] font-semibold">
                            {isPaymentVoucher ? 'المبلغ المحصل' : 'الإجمالي'}
                          </span>
                          <span className="font-extrabold text-base text-[#0A041A] dark:text-[#F4F7FF] tabular-nums whitespace-nowrap">
                            {(isPaymentVoucher ? inv.paid : inv.total).toLocaleString()} <span className="text-[11px] font-medium">ج.م</span>
                          </span>
                        </div>
                      </div>

                      {/* Payment summary grid */}
                      {!inv.isQuote && !isPaymentVoucher && (
                        <div className="grid grid-cols-2 gap-2 bg-white dark:bg-[#110E1E] p-2.5 rounded-xl border border-[#E1EAF8] dark:border-[#25203B] text-xs">
                          <div>
                            <span className="text-[#78839E] dark:text-[#7781A3] block text-[10px]">المدفوع:</span>
                            <span className="font-bold text-[#0F9D6E] tabular-nums">{inv.paid.toLocaleString()} ج.م</span>
                          </div>
                          <div className="text-left">
                            <span className="text-[#78839E] dark:text-[#7781A3] block text-[10px]">المتبقي:</span>
                            <span className={`font-bold tabular-nums ${remaining > 0 ? 'text-[#EF4444]' : 'text-[#47516B] dark:text-[#A1ABCA]'}`}>
                              {remaining.toLocaleString()} ج.م
                            </span>
                          </div>
                        </div>
                      )}

                      {/* Actions */}
                      <div className="flex items-center justify-between pt-2 border-t border-[#E1EAF8] dark:border-[#25203B]">
                        <button 
                          type="button"
                          onClick={() => setPrintingInvoiceId(inv.id)}
                          className="px-3.5 py-2 bg-[#5496FA] text-white rounded-xl text-xs font-bold hover:bg-[#3B82F6] flex items-center gap-1.5 cursor-pointer shadow-xs transition-colors"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>{isPaymentVoucher ? 'معاينة سند القبض' : 'معاينة وطباعة'}</span>
                        </button>

                        <div className="flex items-center gap-1.5">
                          {!isPaymentVoucher && (
                            <button 
                              onClick={() => handleEditClick(inv.id)}
                              className="p-2 text-[#47516B] dark:text-[#A1ABCA] bg-white dark:bg-[#110E1E] border border-[#E1EAF8] dark:border-[#25203B] rounded-xl hover:text-[#2E74E8] dark:hover:text-[#5496FA] hover:border-[#5496FA] transition-colors cursor-pointer"
                              title="تعديل"
                            >
                              <Edit className="w-4 h-4" />
                            </button>
                          )}
                          <button 
                            onClick={() => handleDeleteClick(inv.id)}
                            className="p-2 text-[#EF4444] bg-[#EF4444]/10 border border-[#EF4444]/25 rounded-xl hover:bg-[#EF4444]/20 transition-colors cursor-pointer"
                            title="حذف"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop View: Full Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-right">
                <thead className="bg-[#EEF4FE]/70 dark:bg-[#181429] text-xs font-bold text-[#47516B] dark:text-[#A1ABCA] tracking-wide">
                  <tr>
                    <th className="px-5 py-4 whitespace-nowrap">رقم الفاتورة</th>
                    <th className="px-5 py-4 whitespace-nowrap">التاريخ والوقت</th>
                    <th className="px-5 py-4 whitespace-nowrap">العميل</th>
                    <th className="px-5 py-4 whitespace-nowrap">الإجمالي (ج.م)</th>
                    <th className="px-5 py-4 whitespace-nowrap">المدفوع (ج.م)</th>
                    <th className="px-5 py-4 whitespace-nowrap">الحالة</th>
                    <th className="px-5 py-4 text-center whitespace-nowrap">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E1EAF8] dark:divide-[#25203B] text-sm">
                  {filteredInvoices.length === 0 ? (
                    <tr>
                       <td colSpan={7} className="px-6 py-10 text-center text-[#78839E] dark:text-[#7781A3] font-semibold">لا توجد فواتير سابقة مسجلة</td>
                    </tr>
                  ) : (
                    visibleInvoices.map((inv) => {
                      const mappedName = customerMap.get(inv.customerId);
                      const isPaymentVoucher = !inv.isQuote && inv.items.length === 0 && inv.total === 0;
                      const isFullyPaid = inv.paid >= inv.total;
                      const customerName = inv.isQuote && inv.customCustomerName ? inv.customCustomerName : (mappedName || 'عميل نقدي');
                      return (
                        <tr key={inv.id} className="hover:bg-[#F5F8FF]/70 dark:hover:bg-[#181429]/60 transition-colors">
                          <td className="px-5 py-4 font-mono font-extrabold text-[#2E74E8] dark:text-[#5496FA] tabular-nums whitespace-nowrap">
                            <span dir="ltr" className="inline-block">#{inv.invoiceNumber}</span>
                          </td>
                          <td className="px-5 py-4 text-[#47516B] dark:text-[#A1ABCA] tabular-nums whitespace-nowrap">{formatArabicDateTime(inv.date)}</td>
                          <td className="px-5 py-4 font-bold text-[#0A041A] dark:text-[#F4F7FF] whitespace-nowrap">
                            <span>{customerName}</span>
                          </td>
                          <td className="px-5 py-4 font-extrabold text-[#0A041A] dark:text-[#F4F7FF] tabular-nums whitespace-nowrap">{isPaymentVoucher ? '---' : inv.total.toLocaleString()}</td>
                          <td className="px-5 py-4 font-bold text-[#0F9D6E] tabular-nums whitespace-nowrap">{inv.isQuote ? '---' : inv.paid.toLocaleString()}</td>
                          <td className="px-5 py-4 whitespace-nowrap">
                            {isPaymentVoucher ? (
                              <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-[#EEF4FE] dark:bg-[#5496FA]/15 text-[#2E74E8] dark:text-[#5496FA] whitespace-nowrap border border-[#5496FA]/30">سند قبض</span>
                            ) : inv.isQuote ? (
                              <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-[#FAB55A]/20 text-[#0A041A] dark:text-[#FAB55A] whitespace-nowrap border border-[#FAB55A]/40">عرض سعر معتمد</span>
                            ) : (
                              <>
                                {isFullyPaid && <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-[#0F9D6E]/12 text-[#0F9D6E] whitespace-nowrap">مدفوعة بالكامل</span>}
                                {(!isFullyPaid && inv.paid > 0) && <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-[#FAB55A]/20 text-[#0A041A] dark:text-[#FAB55A] whitespace-nowrap">مدفوعة جزئياً</span>}
                                {inv.paid === 0 && <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-[#EF4444]/12 text-[#EF4444] whitespace-nowrap">آجل بالكامل</span>}
                              </>
                            )}
                          </td>
                          <td className="px-5 py-4 whitespace-nowrap">
                            <div className="flex items-center justify-center gap-2">
                              <button 
                                type="button"
                                onClick={() => {
                                  setPrintingInvoiceId(inv.id);
                                }}
                                className="p-2 text-[#47516B] dark:text-[#A1ABCA] bg-white dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#2E284A] rounded-lg hover:text-[#2E74E8] dark:hover:text-[#5496FA] hover:border-[#5496FA] transition-colors cursor-pointer"
                                title={isPaymentVoucher ? "طباعة ومعاينة سند القبض" : "طباعة ومعاينة الفاتورة"}
                              >
                                <Printer className="w-4 h-4" />
                              </button>
                              {!isPaymentVoucher && (
                                <button 
                                  onClick={() => handleEditClick(inv.id)}
                                  className="p-2 text-[#47516B] dark:text-[#A1ABCA] bg-white dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#2E284A] rounded-lg hover:text-[#0F9D6E] hover:border-[#0F9D6E] transition-colors cursor-pointer"
                                  title="تعديل"
                                >
                                  <Edit className="w-4 h-4" />
                                </button>
                              )}
                              <button 
                                onClick={() => handleDeleteClick(inv.id)}
                                className="p-2 text-[#47516B] dark:text-[#A1ABCA] bg-white dark:bg-[#181429] border border-[#E1EAF8] dark:border-[#2E284A] rounded-lg hover:text-[#EF4444] hover:border-[#EF4444] transition-colors cursor-pointer"
                                title="حذف"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {filteredInvoices.length > visibleCount && (
              <div className="p-4 border-t border-[#E1EAF8] dark:border-[#25203B] bg-[#F5F8FF]/60 dark:bg-[#181429]/60 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setVisibleCount(prev => prev + 50)}
                  className="px-5 py-2.5 bg-[#5496FA] hover:bg-[#3B82F6] text-white rounded-xl text-xs sm:text-sm font-bold cursor-pointer transition-colors shadow-xs whitespace-nowrap"
                >
                  عرض المزيد ({Math.min(50, filteredInvoices.length - visibleCount)} فاتورة إضافية)
                </button>
                <button
                  type="button"
                  onClick={() => setVisibleCount(filteredInvoices.length)}
                  className="px-4 py-2.5 bg-white dark:bg-[#110E1E] border border-[#D4E1F5] dark:border-[#2E284A] text-[#0A041A] dark:text-[#F4F7FF] hover:bg-[#EEF4FE] dark:hover:bg-[#25203B] rounded-xl text-xs sm:text-sm font-bold cursor-pointer transition-colors whitespace-nowrap"
                >
                  عرض الكل ({filteredInvoices.length})
                </button>
              </div>
            )}
          </div>
        )}

        {/* Delete Confirmation Modal */}
        {(() => {
          const isTargetPaymentVoucher =
            !!targetInvoiceToDelete &&
            !targetInvoiceToDelete.isQuote &&
            targetInvoiceToDelete.items.length === 0 &&
            targetInvoiceToDelete.total === 0;
          return (
            <ConfirmDeleteModal
              isOpen={!!invoiceToDelete}
              onClose={() => !isDeleting && setInvoiceToDelete(null)}
              onConfirm={confirmDelete}
              isDeleting={isDeleting}
              title={
                targetInvoiceToDelete?.isQuote
                  ? "تأكيد حذف عرض السعر"
                  : isTargetPaymentVoucher
                  ? "تأكيد حذف سند القبض"
                  : "تأكيد حذف الفاتورة"
              }
              message={
                targetInvoiceToDelete?.isQuote
                  ? "هل أنت متأكد من رغبتك في حذف عرض السعر هذا نهائياً؟"
                  : isTargetPaymentVoucher
                  ? "هل أنت متأكد من رغبتك في حذف سند القبض هذا نهائياً من النظام؟"
                  : "هل أنت متأكد من رغبتك في حذف هذه الفاتورة نهائياً من النظام؟"
              }
              itemName={targetInvoiceToDelete ? `رقم: #${targetInvoiceToDelete.invoiceNumber}` : undefined}
              itemDetails={
                targetInvoiceToDelete ? (
                  <div className="grid grid-cols-2 gap-2 mt-1 text-xs tabular-nums">
                    <div>النوع: {targetInvoiceToDelete.isQuote ? 'عرض سعر' : isTargetPaymentVoucher ? 'سند قبض نقدية' : 'فاتورة بيع'}</div>
                    {!isTargetPaymentVoucher && (
                      <div>الإجمالي: {targetInvoiceToDelete.total.toLocaleString()} ج.م</div>
                    )}
                    <div>{isTargetPaymentVoucher ? 'المبلغ المحصل' : 'المدفوع'}: {targetInvoiceToDelete.paid.toLocaleString()} ج.م</div>
                    {!isTargetPaymentVoucher && (
                      <div>عدد الأصناف: {targetInvoiceToDelete.items?.length || 0}</div>
                    )}
                  </div>
                ) : undefined
              }
              warningNote={
                targetInvoiceToDelete?.isQuote
                  ? "تنبيه: سيتم مسح عرض السعر نهائياً من قائمة الفواتير والعروض."
                  : isTargetPaymentVoucher
                  ? "تنبيه: سيتم مسح سند القبض وإعادة المبلغ تلقائياً إلى مديونية العميل."
                  : "تنبيه: سيتم مسح الفاتورة نهائياً، واسترجاع كميات الأصناف المباعة إلى رصيد المخزن تلقائياً، وتحديث كشف حساب العميل."
              }
              confirmText={
                targetInvoiceToDelete?.isQuote
                  ? "نعم، حذف عرض السعر"
                  : isTargetPaymentVoucher
                  ? "نعم، حذف سند القبض"
                  : "نعم، حذف الفاتورة"
              }
            />
          );
        })()}

      </div>
    </>
  );
}
