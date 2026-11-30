import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Search, ChevronDown, Check, X, Package } from 'lucide-react';
import { InventoryItem } from '../context/AppDataContext';

interface ProductSearchSelectProps {
  inventory: InventoryItem[];
  value: string;
  onChange: (selectedItem: InventoryItem | null) => void;
  placeholder?: string;
  required?: boolean;
}

export default function ProductSearchSelect({
  inventory,
  value,
  onChange,
  placeholder = 'ابحث عن صنف بالاسم أو الكود...',
  required = false
}: ProductSearchSelectProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const wrapperRef = useRef<HTMLDivElement>(null);

  const selectedItem = inventory.find(i => i.id === value);

  // Sync input text with selected item name when not actively searching
  useEffect(() => {
    if (selectedItem) {
      setSearchTerm(selectedItem.name);
    } else if (!value) {
      setSearchTerm('');
    }
  }, [value, selectedItem]);

  // Close dropdown on click outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        // Reset search term to selected item name if closed
        if (selectedItem) {
          setSearchTerm(selectedItem.name);
        } else if (!value) {
          setSearchTerm('');
        }
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [selectedItem, value]);

  const filteredItems = useMemo(() => {
    if (!searchTerm || (selectedItem && searchTerm === selectedItem.name)) return inventory;
    const term = searchTerm.toLowerCase().trim();
    return inventory.filter(item => {
      return (
        (item.name && item.name.toLowerCase().includes(term)) ||
        (item.code && item.code.toLowerCase().includes(term)) ||
        (item.brand && item.brand.toLowerCase().includes(term)) ||
        (item.compatibleCars && item.compatibleCars.toLowerCase().includes(term))
      );
    });
  }, [inventory, searchTerm, selectedItem]);

  const handleSelect = (item: InventoryItem) => {
    onChange(item);
    setSearchTerm(item.name);
    setIsOpen(false);
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    onChange(null);
    setSearchTerm('');
    setIsOpen(false);
  };

  return (
    <div ref={wrapperRef} className="relative w-full">
      <div 
        className={`relative flex items-center border rounded-xl bg-white dark:bg-[#181429] transition-all ${
          isOpen 
            ? 'border-[#5496FA] ring-2 ring-[#5496FA]/25 shadow-sm' 
            : 'border-[#D4E1F5] dark:border-[#2E284A] hover:border-[#5496FA]/60'
        }`}
      >
        <Search className="w-4 h-4 text-[#78839E] dark:text-[#7781A3] absolute right-3 pointer-events-none" />
        
        <input
          type="text"
          value={searchTerm}
          required={required && !value}
          onChange={(e) => {
            setSearchTerm(e.target.value);
            if (!isOpen) setIsOpen(true);
            if (value && e.target.value !== selectedItem?.name) {
              onChange(null);
            }
          }}
          onFocus={() => setIsOpen(true)}
          placeholder={placeholder}
          className="w-full pr-9 pl-16 py-2 text-sm text-[#0A041A] dark:text-[#F4F7FF] placeholder-[#78839E] bg-transparent focus:outline-none rounded-xl"
        />

        <div className="absolute left-2 flex items-center gap-1">
          {value && (
            <button
              type="button"
              onClick={handleClear}
              className="p-1 hover:bg-[#EEF4FE] dark:hover:bg-[#201B36] rounded-full text-[#78839E] hover:text-[#DC2626] transition-colors cursor-pointer"
              title="مسح الاختيار"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsOpen(!isOpen)}
            className="p-1 hover:bg-[#EEF4FE] dark:hover:bg-[#201B36] rounded-full text-[#78839E] transition-colors cursor-pointer"
          >
            <ChevronDown className={`w-4 h-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>

      {isOpen && (
        <div className="absolute z-50 w-full mt-1 bg-white dark:bg-[#110E1E] border border-[#D4E1F5] dark:border-[#25203B] rounded-xl shadow-xl max-h-60 overflow-y-auto divide-y divide-[#EEF4FE] dark:divide-[#25203B] transition-all dir-rtl">
          {filteredItems.length > 0 ? (
            filteredItems.map((item) => {
              const isSelected = item.id === value;
              return (
                <div
                  key={item.id}
                  onClick={() => handleSelect(item)}
                  className={`p-2.5 flex items-center justify-between cursor-pointer hover:bg-[#EEF4FE] dark:hover:bg-[#181429] transition-colors ${
                    isSelected ? 'bg-[#EEF4FE] dark:bg-[#181429]' : ''
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-7 h-7 rounded-lg bg-[#EEF4FE] dark:bg-[#181429] flex items-center justify-center shrink-0 text-[#2E74E8] dark:text-[#5496FA]">
                      <Package className="w-4 h-4" />
                    </div>
                    <div className="truncate">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-[#0A041A] dark:text-[#F4F7FF] truncate">{item.name}</span>
                        {item.code && (
                          <span className="text-[10px] font-mono bg-[#EEF4FE] dark:bg-[#25203B] text-[#47516B] dark:text-[#A1ABCA] px-1.5 py-0.5 rounded tabular-nums">
                            {item.code}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[#47516B] dark:text-[#A1ABCA] flex items-center gap-3 mt-0.5 tabular-nums">
                        {item.brand && <span>الماركة: {item.brand}</span>}
                        <span>متوفر بالمخزن: <strong className={item.quantity > 0 ? 'text-[#0F9D6E] dark:text-emerald-400' : 'text-[#DC2626] dark:text-red-400'}>{item.quantity}</strong></span>
                        {item.purchasePrice > 0 && <span>آخر تكلفة: {item.purchasePrice.toLocaleString()} ج.م</span>}
                      </div>
                    </div>
                  </div>
                  {isSelected && (
                    <Check className="w-4 h-4 text-[#2E74E8] dark:text-[#5496FA] shrink-0 mr-2" />
                  )}
                </div>
              );
            })
          ) : (
            <div className="p-4 text-center text-sm text-[#78839E] dark:text-[#7781A3]">
              لا يوجد صنف مطابق لـ "{searchTerm}"
            </div>
          )}
        </div>
      )}
    </div>
  );
}
