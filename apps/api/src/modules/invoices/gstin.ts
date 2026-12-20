const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** A GSTIN ends in a check character, so most typing mistakes can be told from a real number. */
export function isGstin(s: string): boolean {
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const product = DIGITS.indexOf(s[i]!) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return s[14] === DIGITS[(36 - (sum % 36)) % 36];
}

/** Foreign online services that register in India to charge GST to unregistered buyers get a number that starts with 99. */
export const isForeignGstin = (s: string): boolean => /^99\d{2}[A-Z]{3}\d{5}[A-Z]{2}[0-9A-Z]$/.test(s);

export function findGstins(text: string): string[] {
  const found = text.toUpperCase().match(/(?<![A-Z0-9])\d{2}[A-Z0-9]{13}(?![A-Z0-9])/g) ?? [];
  return [...new Set(found.filter((s) => isGstin(s) || isForeignGstin(s)))];
}
