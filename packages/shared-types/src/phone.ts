const arabicIndicDigits = /[٠-٩]/g;
const easternArabicIndicDigits = /[۰-۹]/g;

export function normalizeEgyptianMobilePhone(raw: string): string | null {
  const ascii = raw
    .replace(arabicIndicDigits, (digit) => String(digit.charCodeAt(0) - 0x660))
    .replace(easternArabicIndicDigits, (digit) => String(digit.charCodeAt(0) - 0x6f0));
  const compact = ascii.trim().replace(/[\s()-]/g, '');

  if (!/^\+?\d+$/.test(compact)) return null;

  let digits = compact.startsWith('+') ? compact.slice(1) : compact;
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('20') && digits.length === 12) {
    digits = digits.slice(2);
  } else if (digits.startsWith('0') && digits.length === 11) {
    digits = digits.slice(1);
  }

  return /^1[0125]\d{8}$/.test(digits) ? `+20${digits}` : null;
}
