const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function iso(year: number, month: number, day: number): string | null {
  const y = year < 100 ? 2000 + year : year;
  const d = new Date(Date.UTC(y, month - 1, day));
  // 31 February would roll over into March.
  if (y < 2000 || y > 2100 || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return d.toISOString().slice(0, 10);
}

/**
 * Reads the date formats that invoices and bank exports use. 03/04/2026 is 3 April in India and 4 March in the US: without
 * dayFirst such a date is not guessed, it is null.
 */
export function parseDate(text: string, dayFirst = false): string | null {
  const s = text.trim().toLowerCase();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[t ].*)?$/.exec(s);
  if (m) return iso(Number(m[1]), Number(m[2]), Number(m[3]));
  const month = (name: string) => MONTHS.indexOf(name.slice(0, 3)) + 1;
  m = /^(\d{1,2})(?:st|nd|rd|th)?[ -]([a-z]{3,9})\.?,?[ -](\d{4}|\d{2})$/.exec(s);
  if (m) return month(m[2]!) ? iso(Number(m[3]), month(m[2]!), Number(m[1])) : null;
  m = /^([a-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})$/.exec(s);
  if (m) return month(m[1]!) ? iso(Number(m[3]), month(m[1]!), Number(m[2])) : null;
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/.exec(s);
  if (!m) return null;
  const [a, b, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (dayFirst || a > 12 || a === b) return iso(y, b, a);
  return b > 12 ? iso(y, a, b) : null;
}

const at = (date: string) => Date.parse(`${date}T00:00:00Z`);
export const daysBetween = (from: string, to: string): number => Math.round((at(to) - at(from)) / 86_400_000);
export const addDays = (date: string, days: number): string => new Date(at(date) + days * 86_400_000).toISOString().slice(0, 10);
/** Today in India as YYYY-MM-DD. */
export const todayInIndia = (now = new Date()): string => now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
/** "20 Dec 2026", for text that people read. */
export const longDate = (date: string): string =>
  new Date(at(date)).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
