import { describe, expect, it } from "vitest";
import { buildReport, creditOpenFrom, type FindingKind, type Invoice } from "../../src/modules/report/report.js";

const ME = "27AAAAA0000A1Z2";
let id = 0;
const invoice = (over: Partial<Invoice> & { vendor: string }): Invoice => ({
  id: ++id,
  toolId: over.vendor.toLowerCase(),
  number: null,
  issuedOn: "2026-12-01",
  periodStart: "2026-12-01",
  periodEnd: "2026-12-31",
  currency: "INR",
  net: 100_000,
  tax: 0,
  total: 100_000,
  seats: null,
  gstins: [],
  ...over,
});
const report = (over: Partial<Parameters<typeof buildReport>[0]>) =>
  buildReport({ invoices: [], charges: [], seats: [], settings: { gstin: ME, rates: { USD: 90 } }, today: "2026-12-20", ...over });
const of = (r: ReturnType<typeof report>, kind: FindingKind) => r.findings.filter((f) => f.kind === kind);
const seats = (toolId: string, assigned: number, active: number) => ({ toolId, assigned, active, asOf: "2026-12-20" });

describe("buildReport", () => {
  it("is empty without data", () =>
    expect(report({})).toMatchObject({ monthlySpend: 0, monthlySaving: 0, gstAtRisk: 0, findings: [], tools: [] }));

  it("spreads a yearly bill over its months and converts it", () => {
    const r = report({
      invoices: [invoice({ vendor: "Slack", currency: "USD", net: 120_000, periodStart: "2026-04-01", periodEnd: "2027-03-31" })],
    });
    expect(r.tools[0]).toMatchObject({ monthly: 10_000, currency: "USD", monthlyInr: 900_000, monthAssumed: false });
  });
  it("reports a missing rate instead of guessing", () => {
    const r = report({ invoices: [invoice({ vendor: "Slack", currency: "EUR" })] });
    expect(r).toMatchObject({ missingRates: ["EUR"], monthlySpend: 0 });
    expect(r.tools[0]!.monthlyInr).toBeNull();
  });
  it("drops a tool that stopped billing", () => {
    expect(report({ invoices: [invoice({ vendor: "Slack", periodStart: "2026-08-01", periodEnd: "2026-08-31" })] }).tools).toEqual([]);
  });

  it("prices idle seats", () => {
    const r = report({ invoices: [invoice({ vendor: "Slack", seats: 10 })], seats: [seats("slack", 10, 7)] });
    expect(of(r, "idle_seats")[0]).toMatchObject({ title: "3 idle seats in Slack", amount: 30_000 });
    expect(r.monthlySaving).toBe(30_000);
  });
  it("finds tools that do the same job, and counts idle seats in them only once", () => {
    const r = report({
      invoices: [invoice({ vendor: "Asana", net: 90_000, seats: 9 }), invoice({ vendor: "ClickUp", net: 50_000, seats: 5 })],
      seats: [seats("asana", 9, 8), seats("clickup", 5, 1)],
    });
    expect(of(r, "overlap")[0]).toMatchObject({ title: "ClickUp and Asana do the same job", amount: 50_000 });
    expect(of(r, "idle_seats")).toHaveLength(2);
    expect(r.monthlySaving).toBe(60_000);
  });
  it("finds what a suite already includes, and two suites", () => {
    const suite = invoice({ vendor: "Google Workspace", toolId: "google-workspace", net: 10_000 });
    expect(of(report({ invoices: [suite, invoice({ vendor: "Zoom" })] }), "overlap")[0]).toMatchObject({
      title: "Zoom: Google Workspace already includes video meetings",
      amount: 100_000,
    });
    const two = report({ invoices: [suite, invoice({ vendor: "Microsoft 365", toolId: "microsoft-365" })] });
    expect(of(two, "overlap")[0]).toMatchObject({ amount: 10_000 });
  });
  it("finds two bills for the same days, but not two months in a row", () => {
    const november = { periodStart: "2026-11-01", periodEnd: "2026-11-30", issuedOn: "2026-11-01" };
    expect(of(report({ invoices: [invoice({ vendor: "Slack" }), invoice({ vendor: "Slack" })] }), "billed_twice")).toHaveLength(1);
    expect(report({ invoices: [invoice({ vendor: "Slack" }), invoice({ vendor: "Slack", ...november })] }).findings).toEqual([]);
  });
  it("finds a higher price a seat, not a larger team", () => {
    const before = { vendor: "Figma", issuedOn: "2026-11-01", periodStart: "2026-11-01", periodEnd: "2026-11-30", seats: 10 };
    const up = report({ invoices: [invoice(before), invoice({ vendor: "Figma", net: 130_000, seats: 10 })] });
    expect(of(up, "price_rise")[0]).toMatchObject({ title: "Figma costs 30% more a seat", amount: 30_000 });
    expect(of(report({ invoices: [invoice(before), invoice({ vendor: "Figma", net: 130_000, seats: 13 })] }), "price_rise")).toEqual([]);
  });

  it("finds GST that can't be claimed without the company's GSTIN", () => {
    const tax = { tax: 18_000, total: 118_000 };
    const r = report({
      invoices: [
        invoice({ vendor: "Zoom", ...tax, gstins: ["9917USA29000OS1"] }),
        invoice({ vendor: "Freshdesk", ...tax }),
        invoice({ vendor: "Keka", ...tax, gstins: [ME] }),
        invoice({ vendor: "Miro", ...tax, currency: "USD" }),
      ],
    });
    expect(r.gstAtRisk).toBe(36_000);
    expect(of(r, "gst_lost").map((f) => f.title)).toEqual([
      "1 invoice from Zoom without your GSTIN",
      "1 invoice from Freshdesk without your GSTIN",
    ]);
    expect(of(r, "gst_lost")[0]!.detail).toContain("reverse charge");
  });
  it("asks for the GSTIN first", () => {
    const r = report({ invoices: [invoice({ vendor: "Zoom", tax: 18_000, total: 118_000 })], settings: { gstin: null, rates: {} } });
    expect(r).toMatchObject({ needsGstin: true, gstAtRisk: 0, findings: [] });
  });
  it("leaves out years whose credit has closed", () => {
    expect(creditOpenFrom("2026-11-30")).toBe("2025-04-01");
    expect(creditOpenFrom("2026-12-01")).toBe("2026-04-01");
    const old = { issuedOn: "2026-03-31", periodStart: "2026-03-31", periodEnd: "2027-03-30" };
    expect(report({ invoices: [invoice({ vendor: "Zoom", tax: 18_000, total: 118_000, ...old })] }).gstAtRisk).toBe(0);
  });
  it("reminds about reverse charge on invoices from abroad", () => {
    expect(of(report({ invoices: [invoice({ vendor: "Slack", currency: "USD", net: 10_000 })] }), "reverse_charge")[0]).toMatchObject({
      amount: 162_000,
    });
  });
  it("finds card charges without an invoice", () => {
    const charge = (chargedOn: string) => ({ toolId: "slack", chargedOn, currency: "INR" as const, amount: 5_000 });
    const r = report({ invoices: [invoice({ vendor: "Slack" })], charges: [charge("2026-12-02"), charge("2026-10-02")] });
    expect(of(r, "no_invoice")[0]).toMatchObject({ title: "1 card charge for Slack without an invoice", amount: 5_000 });
    expect(r.tools).toHaveLength(1);
    expect(report({ charges: [charge("2026-12-02")] }).tools[0]).toMatchObject({ from: "card", monthly: 5_000 });
  });
});
