const ARABIC_INDIC_DIGITS = /[٠-٩]/g;
const EASTERN_ARABIC_INDIC_DIGITS = /[۰-۹]/g;

/**
 * Converts Arabic-Indic (٠-٩) and Persian / Eastern Arabic-Indic (۰-۹) digits to ASCII (0-9).
 */
export function normalizeArabicDigitsToAscii(raw: string): string {
  return raw
    .replace(ARABIC_INDIC_DIGITS, (digit) => String(digit.charCodeAt(0) - 0x660))
    .replace(EASTERN_ARABIC_INDIC_DIGITS, (digit) => String(digit.charCodeAt(0) - 0x6f0));
}

/**
 * Normalizes OTP input (supporting Arabic/Persian digits) to up to 4 ASCII digits.
 */
export function normalizeOtpDigits(raw: string): string {
  return normalizeArabicDigitsToAscii(raw).replace(/\D/g, '').slice(0, 4);
}

/**
 * Normalizes Egyptian National ID input (supporting Arabic/Persian digits).
 * Preserves non-digit characters (other than whitespace) so alphabetic input is rejected rather than silently stripped.
 */
export function normalizeNationalIdInput(raw: string): string {
  return normalizeArabicDigitsToAscii(raw).replace(/\s+/g, '');
}

export function isValidEgyptianNationalId(raw: string): boolean {
  const normalized = normalizeNationalIdInput(raw);
  return /^[0-9]{14}$/.test(normalized);
}
