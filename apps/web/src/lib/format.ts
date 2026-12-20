/** "2025-09-22" becomes "22 Sept 2025". Dates have no time, so they are read in UTC. */
export const day = (date: string) =>
  new Date(date).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

/** Paise or cents as money, whole when there are no small units: ₹1,23,456. */
export const money = (minor: number, currency: string) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency, minimumFractionDigits: minor % 100 === 0 ? 0 : 2 }).format(minor / 100);

/** For totals, where small units only distract. */
export const rupees = (paise: number) => money(Math.round(paise / 100) * 100, "INR");

/** "1,234.5" typed by a person becomes 123450. Null if it is not an amount. */
export const toMinor = (typed: string) => {
  const s = typed.replaceAll(",", "").trim();
  return /^\d{1,9}(\.\d{1,2})?$/.test(s) ? Math.round(Number(s) * 100) : null;
};

/** 1 seat, 2 seats. */
export const plural = (n: number, word: string) => `${n.toLocaleString("en-IN")} ${word}${n === 1 ? "" : "s"}`;
