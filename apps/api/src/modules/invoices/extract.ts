import { addDays, parseDate } from "../../lib/dates.js";
import { findTool } from "../catalogue/catalogue.js";
import { findGstins } from "./gstin.js";

export const CURRENCIES = ["INR", "USD", "EUR", "GBP"] as const;
export type Currency = (typeof CURRENCIES)[number];

/** What the report needs from one invoice. Money is in hundredths (paise, cents). */
export interface InvoiceData {
  toolId: string | null;
  vendor: string | null;
  number: string | null;
  issuedOn: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  currency: Currency | null;
  net: number | null;
  tax: number | null;
  total: number | null;
  seats: number | null;
  gstins: string[];
}

/** The same fields as they are printed. Whoever finds them, the parser or Claude, hands over copies of the invoice's own words. */
export interface Printed {
  vendor?: string | null | undefined;
  number?: string | null | undefined;
  issuedOn?: string | null | undefined;
  periodStart?: string | null | undefined;
  periodEnd?: string | null | undefined;
  currency?: string | null | undefined;
  net?: string | null | undefined;
  tax?: string | null | undefined;
  total?: string | null | undefined;
  seats?: string | null | undefined;
}

const AMOUNT = String.raw`(?:(?:INR|USD|EUR|GBP|Rs\.?|US\$|[₹$€£])\s?)?\d[\d,]*(?:\.\d{1,2})?`;
const DATE = String.raw`(?:\d{4}-\d{2}-\d{2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{1,2}(?:st|nd|rd|th)?[ -][A-Za-z]{3,9}\.?,?[ -]\d{4}|[A-Za-z]{3,9}\.? \d{1,2}(?:st|nd|rd|th)?,? \d{4})`;

const first = (text: string, ...patterns: RegExp[]): string | null => {
  for (const p of patterns) {
    const m = p.exec(text);
    if (m?.[1]) return m[1].trim();
  }
  return null;
};
/** The amount at the end of the last line that starts with one of the labels. The last, because totals come after the items. */
const amountAfter = (text: string, label: string): string | null => {
  const found = [...text.matchAll(new RegExp(String.raw`^[ \t]*(?:${label})\b[^\n]*?(${AMOUNT})[ \t]*(?:INR|USD|EUR|GBP)?[ \t]*$`, "gim"))];
  return found.at(-1)?.[1] ?? null;
};

export function parseAmount(s: string | null | undefined): number | null {
  if (!s) return null;
  const digits = s.replace(/^[^\d]*/, "").replace(/[^\d.,]/g, "");
  // 1,234.50 and 1,23,456 but not 1.234,50, which would be read a hundred times too small or too large.
  if (!/^\d{1,3}(?:,\d{2,3})*(?:\.\d{1,2})?$|^\d+(?:\.\d{1,2})?$/.test(digits)) return null;
  const value = Math.round(Number(digits.replaceAll(",", "")) * 100);
  return value <= 100_000_000_000 ? value : null;
}

export function parseCurrency(s: string | null | undefined): Currency | null {
  if (!s) return null;
  if (/INR|₹|\bRs\b|rupee/i.test(s)) return "INR";
  if (/EUR|€/i.test(s)) return "EUR";
  if (/GBP|£/i.test(s)) return "GBP";
  return /USD|\$/i.test(s) ? "USD" : null;
}

/** The patterns below look at one line at a time, and their cost grows with the square of its length. */
export const wrapLines = (text: string): string => text.replace(/[^\n]{300}(?=[^\n])/g, "$&\n");

/** Reads the fields that most software invoices print the same way. */
export function findPrinted(text: string): Printed {
  const period = new RegExp(String.raw`(${DATE})\s*(?:-|–|—|to|until|through)\s*(${DATE})`, "i").exec(text);
  const indianTax = ["IGST", "CGST", "SGST", "UTGST"].map((t) => parseAmount(amountAfter(text, t))).filter((n) => n !== null);
  // "Amount due: 0.00" on a paid invoice is not its total, so that label only counts if there is no other.
  const total =
    amountAfter(text, "(?:grand |invoice )?total(?! ?(?:excl|before|tax|[ics]?gst|vat|discount|savings?))") ??
    amountAfter(text, "amount (?:due|paid|payable)");
  const seats = first(
    text,
    /\b(\d{1,5})\s*(?:x\s*)?(?:seats?|users?|licen[cs]es?|members?)\b/i,
    /\b(?:seats?|users?|licen[cs]es?|members?|quantity|qty)\s*[:x]?\s*(\d{1,5})\b(?![.,]\d)/i,
  );
  return {
    number: first(
      text,
      /\binvoice\s*(?:no|number|num|id|#)\.?\s*[:#]?\s*([A-Z0-9][A-Z0-9/_-]{2,39})\b/i,
      /\binvoice\s*[:#]\s*([A-Z0-9][A-Z0-9/_-]{2,39})\b/i,
    ),
    issuedOn: first(
      text,
      new RegExp(String.raw`\b(?:invoice date|date of issue|issue date|issued on|billing date|date issued)\s*:?\s*(${DATE})`, "i"),
      new RegExp(String.raw`^[ \t]*date\s*:?\s*(${DATE})`, "im"),
    ),
    periodStart: period?.[1] ?? null,
    periodEnd: period?.[2] ?? null,
    currency: total && parseCurrency(total) ? total : (/\b(?:INR|USD|EUR|GBP)\b|[₹€£]|US\$|\bRs\b|\$/.exec(text)?.[0] ?? null),
    net: amountAfter(text, "sub ?-?total|taxable (?:value|amount)|total (?:excl|before)[a-z]*|net amount"),
    tax: indianTax.length
      ? (indianTax.reduce((a, b) => a + b, 0) / 100).toFixed(2)
      : amountAfter(text, "(?:total )?(?:tax|gst|vat)(?! ?(?:id|no|number|in\\b|invoice))"),
    total,
    seats,
  };
}

/** Turns printed fields into values, and says what is still missing or does not add up. */
export function toData(text: string, printed: Printed): { data: InvoiceData; problems: string[] } {
  const gstins = findGstins(text);
  const currency = parseCurrency(printed.currency);
  // An Indian invoice writes the day first; on any other, an unclear date is left to a person.
  const dayFirst = currency === "INR" && gstins.length > 0;
  const date = (s: string | null | undefined) => (s ? parseDate(s, dayFirst) : null);
  const tool = findTool(printed.vendor ?? text);
  const total = parseAmount(printed.total);
  let tax = parseAmount(printed.tax);
  let net = parseAmount(printed.net);
  if (total !== null && net !== null && tax === null && total >= net) tax = total - net;
  else if (total !== null && net === null) net = total - (tax ?? 0);
  if (total !== null && tax === null) tax = 0;
  const seats = printed.seats ? Number(/\d+/.exec(printed.seats)?.[0] ?? 0) : 0;
  let [periodStart, periodEnd] = [date(printed.periodStart), date(printed.periodEnd)];
  if (!periodStart || !periodEnd || periodEnd <= periodStart) periodStart = periodEnd = null;
  // "1 Dec to 1 Jan" and "1 Dec to 31 Dec" are the same month.
  else if (periodEnd.slice(8) === periodStart.slice(8)) periodEnd = addDays(periodEnd, -1);
  const data: InvoiceData = {
    toolId: tool?.id ?? null,
    vendor: tool?.name ?? (printed.vendor?.slice(0, 120) || null),
    number: printed.number?.slice(0, 60) ?? null,
    issuedOn: date(printed.issuedOn),
    periodStart,
    periodEnd,
    currency,
    net,
    tax,
    total,
    seats: seats > 0 && seats <= 100_000 ? seats : null,
    gstins,
  };
  return { data, problems: problemsOf(data) };
}

export function problemsOf(d: InvoiceData): string[] {
  const missing = (
    [
      ["vendor", "the tool"],
      ["issuedOn", "the invoice date"],
      ["currency", "the currency"],
      ["total", "the total"],
    ] as const
  ).filter(([key]) => d[key] === null);
  const problems = missing.map(([, name]) => `Could not read ${name}`);
  if (d.net !== null && d.tax !== null && d.total !== null && Math.abs(d.net + d.tax - d.total) > 100)
    problems.push("The amount before tax and the tax do not add up to the total");
  return problems;
}

/** Fields from a model count only if the invoice really prints them. */
export function onlyPrinted(text: string, found: Printed): Printed {
  const squash = (s: string) => s.toLowerCase().replace(/\s+/g, "");
  const page = squash(text);
  return Object.fromEntries(
    Object.entries(found).map(([k, v]) => [k, typeof v === "string" && v.trim() && page.includes(squash(v)) ? v.trim() : null]),
  );
}
