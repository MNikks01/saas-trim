import { parseDate } from "../../lib/dates.js";
import { findTool, toolNamed } from "../catalogue/catalogue.js";
import { parseAmount, parseCurrency, type Currency } from "../invoices/extract.js";

export class CsvError extends Error {}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    if (row.some((c) => c.trim() !== "")) rows.push(row.map((c) => c.trim()));
    [row, cell] = [[], ""];
  };
  for (let i = text.startsWith("\ufeff") ? 1 : 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i]!;
      else quoted = false;
    } else if (c === '"' && cell.trim() === "") [cell, quoted] = ["", true];
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n") endRow();
    else if (c !== "\r") cell += c;
  }
  if (quoted) throw new CsvError("A quoted cell is never closed");
  endRow();
  return rows;
}

/** Finds the header row: banks print the account's details above the table. */
function table<K extends string>(
  text: string,
  columns: Record<K, RegExp>,
  required: NoInfer<K>[],
): { rows: string[][]; at: Record<K, number> } {
  const rows = parseCsv(text);
  for (const [i, row] of rows.slice(0, 40).entries()) {
    const at = Object.fromEntries(Object.entries<RegExp>(columns).map(([k, re]) => [k, row.findIndex((c) => re.test(c))])) as Record<
      K,
      number
    >;
    if (required.every((k) => at[k] >= 0)) return { rows: rows.slice(i + 1), at };
  }
  throw new CsvError(`No header row with the columns ${required.join(", ")}`);
}

export interface Charge {
  toolId: string;
  chargedOn: string;
  currency: Currency;
  amount: number;
}

/** Keeps only rows that name a known software tool. Salaries, rent and everything else in a statement are never stored. */
export function readStatement(text: string): { charges: Charge[]; rows: number; unreadable: number } {
  const { rows, at } = table(
    text,
    {
      date: /^(?:transaction |txn |value |posting )?date$/i,
      description: /^(?:description|narration|particulars|merchant|details|transaction details|remarks)$/i,
      amount: /^(?:amount|debit|withdrawal|dr)\b/i,
      currency: /^currency$/i,
      type: /^(?:type|dr ?\/ ?cr|cr ?\/ ?dr)$/i,
    },
    ["date", "description", "amount"],
  );
  let unreadable = 0;
  // Some banks print spending with a minus, others print refunds with one. Most rows of a statement are spending.
  const signed = rows.map((r) => r[at.amount] ?? "").filter((c) => /\d/.test(c));
  const spendingIsNegative = signed.filter((c) => c.startsWith("-")).length > signed.length / 2;
  const charges = rows.flatMap((r): Charge[] => {
    const tool = findTool((r[at.description] ?? "").slice(0, 300));
    const printed = r[at.amount] ?? "";
    const credit = /cr/i.test(printed) || /^(?:cr|credit)/i.test(r[at.type] ?? "") || printed.startsWith("-") !== spendingIsNegative;
    if (!tool || printed === "" || credit) return [];
    const chargedOn = parseDate(r[at.date] ?? "", true);
    const amount = parseAmount(printed.replace(/^-/, ""));
    if (!chargedOn || !amount) {
      unreadable++;
      return [];
    }
    return [{ toolId: tool.id, chargedOn, currency: parseCurrency(r[at.currency] ?? printed) ?? "INR", amount }];
  });
  return { charges, rows: rows.length, unreadable };
}

export interface Seats {
  toolId: string;
  assigned: number;
  active: number;
}
export const ACTIVE_DAYS = 30;

/** Counts people, then forgets them: names and addresses are never stored. */
export function readSeats(text: string, isActive: (lastActive: string) => boolean): { seats: Seats[]; unknownTools: string[] } {
  const { rows, at } = table(
    text,
    {
      tool: /^(?:tool|app|application|product|software)(?: name)?$/i,
      person: /^(?:email|user|member|person|employee|username)(?: address| name| email)?$/i,
      last: /^last[ _-]?(?:active|activity|login|seen|sign[ -]?in|used)(?: date| at| on)?$/i,
    },
    ["tool", "person", "last"],
  );
  const people = new Map<string, Map<string, boolean>>();
  const unknownTools = new Set<string>();
  for (const r of rows) {
    const name = r[at.tool] ?? "";
    const tool = toolNamed(name);
    const person = (r[at.person] ?? "").toLowerCase();
    if (!tool || person === "") {
      if (!tool && name) unknownTools.add(name.slice(0, 80));
      continue;
    }
    const printed = r[at.last] ?? "";
    const last = parseDate(printed, true);
    // "Today" or a format we can't read must not turn a working person into an idle seat. Blank and "never" are idle.
    if (!last && !/^(?:|-|never|n\/a|null|none)$/i.test(printed))
      throw new CsvError(`Could not read the date "${printed.slice(0, 40)}" for ${tool.name}`);
    const of = people.get(tool.id) ?? new Map<string, boolean>();
    of.set(person, (of.get(person) ?? false) || (last !== null && isActive(last)));
    people.set(tool.id, of);
  }
  const seats = [...people].map(([toolId, p]) => ({ toolId, assigned: p.size, active: [...p.values()].filter(Boolean).length }));
  return { seats, unknownTools: [...unknownTools].slice(0, 50) };
}
