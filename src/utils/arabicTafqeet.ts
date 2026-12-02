const ONES = [
  '',
  'واحد',
  'اثنان',
  'ثلاثة',
  'أربعة',
  'خمسة',
  'ستة',
  'سبعة',
  'ثمانية',
  'تسعة',
  'عشرة',
  'أحد عشر',
  'اثنا عشر',
  'ثلاثة عشر',
  'أربعة عشر',
  'خمسة عشر',
  'ستة عشر',
  'سبعة عشر',
  'ثمانية عشر',
  'تسعة عشر',
];

const TENS = [
  '',
  'عشرة',
  'عشرون',
  'ثلاثون',
  'أربعون',
  'خمسون',
  'ستون',
  'سبعون',
  'ثمانون',
  'تسعون',
];

const HUNDREDS = [
  '',
  'مائة',
  'مائتان',
  'ثلاثمائة',
  'أربعمائة',
  'خمسمائة',
  'ستمائة',
  'سبعمائة',
  'ثمانمائة',
  'تسعمائة',
];

function convertThreeDigits(num: number): string {
  if (num === 0) return '';
  const h = Math.floor(num / 100);
  const rem = num % 100;
  const parts: string[] = [];

  if (h > 0) {
    parts.push(HUNDREDS[h]);
  }

  if (rem > 0) {
    if (rem < 20) {
      parts.push(ONES[rem]);
    } else {
      const o = rem % 10;
      const t = Math.floor(rem / 10);
      if (o > 0) {
        parts.push(`${ONES[o]} و${TENS[t]}`);
      } else {
        parts.push(TENS[t]);
      }
    }
  }

  return parts.join(' و');
}

export function numberToArabicTafqeet(amount: number): string {
  const cleanAmount = Math.round(Math.abs(Number(amount) || 0));
  if (cleanAmount === 0) {
    return 'فقط وقدره: صفر جنيه مصري لا غير.';
  }

  const millions = Math.floor(cleanAmount / 1000000);
  const thousands = Math.floor((cleanAmount % 1000000) / 1000);
  const remainder = cleanAmount % 1000;

  const segments: string[] = [];

  if (millions > 0) {
    if (millions === 1) {
      segments.push('مليون');
    } else if (millions === 2) {
      segments.push('مليونان');
    } else if (millions >= 3 && millions <= 10) {
      segments.push(`${convertThreeDigits(millions)} ملايين`);
    } else {
      segments.push(`${convertThreeDigits(millions)} مليون`);
    }
  }

  if (thousands > 0) {
    if (thousands === 1) {
      segments.push('ألف');
    } else if (thousands === 2) {
      segments.push('ألفان');
    } else if (thousands >= 3 && thousands <= 10) {
      segments.push(`${convertThreeDigits(thousands)} آلاف`);
    } else {
      segments.push(`${convertThreeDigits(thousands)} ألف`);
    }
  }

  if (remainder > 0) {
    segments.push(convertThreeDigits(remainder));
  }

  const words = segments.join(' و');
  return `فقط وقدره: ${words} جنيه مصري لا غير.`;
}
