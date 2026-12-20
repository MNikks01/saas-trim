import { addDays, daysBetween, longDate } from "../../lib/dates.js";
import { CATEGORIES, toolById, type Category } from "../catalogue/catalogue.js";
import type { Charge, Seats } from "../imports/csv.js";
import type { Currency } from "../invoices/extract.js";
import { isForeignGstin } from "../invoices/gstin.js";

/** An invoice that was read completely, or completed by a person. */
export interface Invoice {
  id: number;
  toolId: string | null;
  vendor: string;
  number: string | null;
  issuedOn: string;
  periodStart: string | null;
  periodEnd: string | null;
  currency: Currency;
  net: number;
  tax: number;
  total: number;
  seats: number | null;
  gstins: string[];
}
export interface Settings {
  gstin: string | null;
  /** Rupees for one unit, as the owner's bank charges it. */
  rates: Partial<Record<Currency, number>>;
}
export interface ToolLine {
  key: string;
  name: string;
  category: string | null;
  /** In the currency it is billed in, a month, before tax. */
  monthly: number;
  currency: Currency;
  /** In paise, or null without an exchange rate. */
  monthlyInr: number | null;
  /** The bill states no period, so it is taken as one month. */
  monthAssumed: boolean;
  from: "invoice" | "card";
  seats: number | null;
  active: number | null;
  invoiceIds: number[];
}
export type FindingKind = "idle_seats" | "overlap" | "price_rise" | "billed_twice" | "gst_lost" | "reverse_charge" | "no_invoice";
export interface Finding {
  kind: FindingKind;
  title: string;
  detail: string;
  /** In paise. Per month for idle_seats, overlap, price_rise and billed_twice, once for the others. Null without a rate. */
  amount: number | null;
  invoiceIds: number[];
}
export interface Report {
  asOf: string;
  monthlySpend: number;
  /** Idle seats and overlapping tools, with nothing counted twice. */
  monthlySaving: number;
  /** GST paid on invoices that do not carry the company's GSTIN and can still be corrected. */
  gstAtRisk: number;
  findings: Finding[];
  tools: ToolLine[];
  /** Currencies with bills but no rate. Their amounts are in no total. */
  missingRates: Currency[];
  needsGstin: boolean;
}

/** A tool with no bill for this long after its last period is taken as cancelled. */
const GRACE_DAYS = 45;
const PRICE_RISE = 1.05;
const IGST = 0.18;

const months = (i: Invoice): number =>
  i.periodStart && i.periodEnd ? Math.max(1, Math.round((daysBetween(i.periodStart, i.periodEnd) + 1) / 30.44)) : 1;
const keyOf = (i: { toolId: string | null; vendor: string }): string => i.toolId ?? `vendor:${i.vendor.toLowerCase()}`;
const n = (x: number, word: string) => `${x.toLocaleString("en-IN")} ${word}${x === 1 ? "" : "s"}`;
export const money = (minor: number, currency: Currency): string =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: minor % 100 === 0 ? 0 : 2 }).format(minor / 100);

/** Section 16(4) of the CGST Act: credit for a financial year can be taken until 30 November after it ends. */
export const creditOpenFrom = (today: string): string => `${Number(today.slice(0, 4)) - (today.slice(5, 7) === "12" ? 0 : 1)}-04-01`;

export function buildReport(input: {
  invoices: Invoice[];
  charges: Charge[];
  seats: (Seats & { asOf: string })[];
  settings: Settings;
  today: string;
}): Report {
  const { invoices, charges, seats, settings, today } = input;
  const missing = new Set<Currency>();
  const inr = (amount: number, currency: Currency): number | null => {
    if (currency === "INR") return amount;
    const rate = settings.rates[currency];
    if (rate === undefined) missing.add(currency);
    return rate === undefined ? null : Math.round(amount * rate);
  };
  const findings: Finding[] = [];
  const tools: ToolLine[] = [];

  const usage = new Map(seats.map((s) => [s.toolId, s]));
  const byTool = Map.groupBy(
    [...invoices].sort((a, b) => b.issuedOn.localeCompare(a.issuedOn) || b.id - a.id),
    keyOf,
  );
  for (const [key, list] of byTool) {
    const latest = list[0]!;
    const until = latest.periodEnd ?? addDays(latest.issuedOn, 30);
    if (addDays(until, GRACE_DAYS) < today) continue;
    // Bills for the same days: two accounts, or a seat added in the middle of a period.
    const current = latest.periodStart
      ? list.filter(
          (i) =>
            i === latest ||
            (i.currency === latest.currency &&
              i.periodStart &&
              i.periodEnd &&
              i.periodStart <= latest.periodEnd! &&
              i.periodEnd > latest.periodStart!),
        )
      : [latest];
    const monthly = Math.round(current.reduce((sum, i) => sum + i.net / months(i), 0));
    const known = current.every((i) => i.seats !== null);
    const used = latest.toolId === null ? undefined : usage.get(latest.toolId);
    const tool = toolById(latest.toolId);
    tools.push({
      key,
      name: latest.vendor,
      category: tool ? CATEGORIES[tool.category] : null,
      monthly,
      currency: latest.currency,
      monthlyInr: inr(monthly, latest.currency),
      monthAssumed: !latest.periodStart,
      from: "invoice",
      seats: known ? current.reduce((sum, i) => sum + i.seats!, 0) : (used?.assigned ?? null),
      active: used?.active ?? null,
      invoiceIds: current.map((i) => i.id),
    });

    const other = current[1];
    if (other) {
      const smaller = Math.min(...current.map((i) => Math.round(i.net / months(i))));
      findings.push({
        kind: "billed_twice",
        title: `${latest.vendor} is billed ${n(current.length, "time")} for the same days`,
        detail: "This can be a second account that another team opened, or seats added during the period. Check who owns each bill.",
        amount: inr(smaller, latest.currency),
        invoiceIds: current.map((i) => i.id),
      });
    }
    const before = list.find((i) => !current.includes(i) && i.currency === latest.currency);
    if (before && !other) {
      const bySeat = latest.seats !== null && before.seats !== null;
      const price = (i: Invoice) => i.net / months(i) / (bySeat ? i.seats! : 1);
      // Without seat numbers on both bills a higher total may only mean more people.
      if (bySeat && price(latest) > price(before) * PRICE_RISE)
        findings.push({
          kind: "price_rise",
          title: `${latest.vendor} costs ${Math.round((price(latest) / price(before) - 1) * 100)}% more a seat`,
          detail: `${money(Math.round(price(before)), before.currency)} a seat a month on the bill of ${longDate(before.issuedOn)}, ${money(Math.round(price(latest)), latest.currency)} on the bill of ${longDate(latest.issuedOn)}.`,
          amount: inr(Math.round((price(latest) - price(before)) * latest.seats!), latest.currency),
          invoiceIds: [before.id, latest.id],
        });
    }
  }

  for (const [toolId, list] of Map.groupBy(charges, (c) => c.toolId)) {
    const tool = toolById(toolId);
    if (!tool) continue;
    const billed = byTool.get(toolId) ?? [];
    const latest = list.reduce((a, b) => (b.chargedOn > a.chargedOn ? b : a));
    if (!tools.some((t) => t.key === toolId) && addDays(latest.chargedOn, 30 + GRACE_DAYS) >= today) {
      const used = usage.get(toolId);
      tools.push({
        key: toolId,
        name: tool.name,
        category: CATEGORIES[tool.category],
        monthly: latest.amount,
        currency: latest.currency,
        monthlyInr: inr(latest.amount, latest.currency),
        monthAssumed: true,
        from: "card",
        seats: used?.assigned ?? null,
        active: used?.active ?? null,
        invoiceIds: [],
      });
    }
    const open = list.filter(
      (c) => c.chargedOn >= creditOpenFrom(today) && !billed.some((i) => Math.abs(daysBetween(i.issuedOn, c.chargedOn)) <= 15),
    );
    if (open.length > 0) {
      const amounts = open.map((c) => inr(c.amount, c.currency));
      findings.push({
        kind: "no_invoice",
        title: `${n(open.length, "card charge")} for ${tool.name} without an invoice`,
        detail:
          "Without a tax invoice there is no GST credit, and no proof of the expense. Download the invoices from the tool's billing page.",
        amount: amounts.includes(null) ? null : amounts.reduce<number>((a, b) => a + (b ?? 0), 0),
        invoiceIds: [],
      });
    }
  }

  // Overlaps first: a tool that may go entirely is not counted again for its idle seats.
  const dropped = new Set<string>();
  const cost = (t: ToolLine) => t.monthlyInr ?? 0;
  for (const category of Object.keys(CATEGORIES) as Category[]) {
    const members = tools.filter((t) => !dropped.has(t.key) && toolById(t.key)?.category === category);
    const suite = tools.find((t) => !dropped.has(t.key) && toolById(t.key)?.includes?.includes(category));
    const sorted = members.sort((a, b) => cost(b) - cost(a));
    const keep = suite ?? sorted[0];
    const extra = suite ? sorted : sorted.slice(1);
    if (!keep || extra.length === 0) continue;
    const names = extra.map((t) => t.name).join(" and ");
    extra.forEach((t) => dropped.add(t.key));
    findings.push({
      kind: "overlap",
      title: suite
        ? `${names}: ${suite.name} already includes ${CATEGORIES[category].toLowerCase()}`
        : `${names} and ${keep.name} do the same job`,
      detail: suite
        ? `You pay for ${suite.name} and for ${names}. If the version in ${suite.name} is good enough, the whole cost goes away.`
        : `You use them for the same need: ${CATEGORIES[category].toLowerCase()}. Keeping only ${keep.name}, the most expensive, would save this much. Moving people to it may need more seats there.`,
      amount: extra.some((t) => t.monthlyInr === null) ? null : extra.reduce((sum, t) => sum + cost(t), 0),
      invoiceIds: [...extra, keep].flatMap((t) => t.invoiceIds),
    });
  }
  for (const t of tools) {
    if (t.seats === null || t.active === null || t.active >= t.seats) continue;
    const idle = t.seats - t.active;
    const all = dropped.has(t.key);
    findings.push({
      kind: "idle_seats",
      title: `${n(idle, "idle seat")} in ${t.name}`,
      detail: `${n(t.seats, "seat")} paid for, ${t.active} used in the 30 days before ${longDate(usage.get(t.key)!.asOf)}.${all ? " Not added to the total, because dropping the tool is counted above." : " Remove them before the next renewal."}`,
      amount: t.monthlyInr === null ? null : Math.floor((t.monthlyInr / t.seats) * idle),
      invoiceIds: t.invoiceIds,
    });
  }

  const open = invoices.filter((i) => i.issuedOn >= creditOpenFrom(today) && i.issuedOn <= today);
  let gstAtRisk = 0;
  // A foreign VAT is not GST: an invoice in rupees, or one with an Indian tax number, is what counts.
  const taxed = open.filter((i) => i.tax > 0 && (i.currency === "INR" || i.gstins.some((g) => g !== settings.gstin)));
  if (settings.gstin !== null) {
    for (const [, list] of Map.groupBy(
      taxed.filter((i) => !i.gstins.includes(settings.gstin!)),
      keyOf,
    )) {
      const amounts = list.map((i) => inr(i.tax, i.currency));
      const foreign = list.some((i) => i.gstins.some(isForeignGstin));
      const sum = amounts.reduce<number>((a, b) => a + (b ?? 0), 0);
      gstAtRisk += sum;
      findings.push({
        kind: "gst_lost",
        title: `${n(list.length, "invoice")} from ${list[0]!.vendor} without your GSTIN`,
        detail: foreign
          ? "The supplier is abroad and charged GST because it took you for a consumer. Add your GSTIN to the billing settings: it then stops charging GST, and you pay it yourself under reverse charge and take the credit."
          : "You can take credit for this GST only if the invoice carries your GSTIN. Add it to the billing settings and ask for corrected invoices.",
        amount: amounts.includes(null) ? null : sum,
        invoiceIds: list.map((i) => i.id),
      });
    }
  }
  const abroad = open.filter(
    (i) => i.tax === 0 && i.currency !== "INR" && !i.gstins.some((g) => g !== settings.gstin && !isForeignGstin(g)),
  );
  if (settings.gstin !== null && abroad.length > 0) {
    const amounts = abroad.map((i) => inr(Math.round(i.net * IGST), i.currency));
    findings.push({
      kind: "reverse_charge",
      title: `${n(abroad.length, "invoice")} from abroad without GST`,
      detail: `A registered business pays 18% IGST on imported software itself, in GSTR-3B, and can usually take it back as credit in the same return. Ask your accountant whether ${[...new Set(abroad.map((i) => i.vendor))].join(", ")} were reported.`,
      amount: amounts.includes(null) ? null : amounts.reduce<number>((a, b) => a + (b ?? 0), 0),
      invoiceIds: abroad.map((i) => i.id),
    });
  }

  const sum = (kinds: FindingKind[]) => findings.filter((f) => kinds.includes(f.kind)).reduce((a, f) => a + (f.amount ?? 0), 0);
  const twice = tools
    .filter((t) => dropped.has(t.key) && t.seats !== null && t.active !== null && t.active < t.seats)
    .reduce((a, t) => a + Math.floor((cost(t) / t.seats!) * (t.seats! - t.active!)), 0);
  const order: FindingKind[] = ["overlap", "idle_seats", "gst_lost", "billed_twice", "price_rise", "no_invoice", "reverse_charge"];
  return {
    asOf: today,
    monthlySpend: tools.reduce((a, t) => a + cost(t), 0),
    monthlySaving: sum(["overlap", "idle_seats"]) - twice,
    gstAtRisk,
    findings: findings.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || (b.amount ?? 0) - (a.amount ?? 0)),
    tools: tools.sort((a, b) => cost(b) - cost(a) || a.name.localeCompare(b.name)),
    missingRates: [...missing].sort(),
    needsGstin: settings.gstin === null,
  };
}
