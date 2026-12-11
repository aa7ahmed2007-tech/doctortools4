/**
 * Formats a phone number (especially Egyptian local mobile numbers like 010xxxxxxxx)
 * into clean international digits suitable for https://wa.me/<digits> links.
 */
export function formatWhatsAppPhone(rawPhone?: string | null): string {
  if (!rawPhone) return '';
  let digits = String(rawPhone).replace(/\D/g, '');
  if (!digits) return '';

  // Strip international exit prefix "00"
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }

  // Already has Egypt country code (20...)
  if (digits.startsWith('20') && digits.length >= 11) {
    return digits;
  }

  // Local Egyptian number starting with 0 (e.g. 010..., 011..., 012..., 015...) -> 2010...
  if (digits.startsWith('0')) {
    return `2${digits}`;
  }

  // Local Egyptian mobile without leading 0 (10 digits starting with 1) -> 201...
  if (digits.length === 10 && digits.startsWith('1')) {
    return `20${digits}`;
  }

  return digits;
}
