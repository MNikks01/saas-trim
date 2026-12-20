import { describe, expect, it } from "vitest";
import { COMPANY, pdf, samples } from "../../demo/samples.ts";
import { parseDate } from "../../src/lib/dates.js";
import { CATALOGUE, findTool } from "../../src/modules/catalogue/catalogue.js";
import { findPrinted, onlyPrinted, parseAmount, toData, wrapLines } from "../../src/modules/invoices/extract.js";
import { findGstins, isForeignGstin, isGstin } from "../../src/modules/invoices/gstin.js";
import { pdfText } from "../../src/modules/invoices/pdf.js";

const read = (text: string) => toData(text, findPrinted(text));
const sample = (name: string) => samples("2026-12-20").find((s) => s.fileName === name)!;

describe("parseDate", () => {
  it.each([
    ["2026-12-01", "2026-12-01"],
    ["1 Dec 2026", "2026-12-01"],
    ["01-Dec-26", "2026-12-01"],
    ["December 1, 2026", "2026-12-01"],
    ["Dec 1st, 2026", "2026-12-01"],
    ["25/12/2026", "2026-12-25"],
    ["12/25/2026", "2026-12-25"],
  ])("reads %s", (text, date) => expect(parseDate(text)).toBe(date));
  it("does not guess between day and month", () => {
    expect(parseDate("03/04/2026")).toBeNull();
    expect(parseDate("03/04/2026", true)).toBe("2026-04-03");
  });
  it.each(["31/02/2026", "soon", "", "99 Foo 2026", "2026-13-01"])("refuses %s", (text) => expect(parseDate(text, true)).toBeNull());
});

describe("parseAmount", () => {
  it.each([
    ["INR 1,23,456.50", 12345650],
    ["$1,234", 123400],
    ["Rs. 999.5", 99950],
  ])("reads %s", (text, minor) => expect(parseAmount(text)).toBe(minor));
  it.each(["1.234,50", "free", null])("refuses %s", (text) => expect(parseAmount(text)).toBeNull());
});

describe("GSTIN", () => {
  it("checks the last character", () => {
    expect(isGstin(COMPANY.gstin)).toBe(true);
    expect(isGstin("27AAAAA0000A1Z5")).toBe(false);
  });
  it("knows the numbers of foreign suppliers", () => {
    expect(isForeignGstin("9917USA29000OS1")).toBe(true);
    expect(isForeignGstin(COMPANY.gstin)).toBe(false);
  });
  it("finds each number once", () =>
    expect(findGstins(`A ${COMPANY.gstin} B ${COMPANY.gstin.toLowerCase()} 27AAAAA0000A1Z5`)).toEqual([COMPANY.gstin]));
});

describe("findTool", () => {
  it("has no alias that belongs to two tools", () => {
    const aliases = CATALOGUE.flatMap((t) => t.aliases);
    expect(new Set(aliases).size).toBe(aliases.length);
    expect(new Set(CATALOGUE.map((t) => t.id)).size).toBe(CATALOGUE.length);
  });
  it.each([
    ["PAYPAL *FIGMA.COM SAN FRANCISCO", "figma"],
    ["GOOGLE *WORKSPACE_EXAMPLE", "google-workspace"],
    ["Zoho Desk annual", "zoho-desk"],
    ["Figma Inc. Pay with Stripe, or ask on Slack", "figma"],
    ["PO Box 12, Mumbai", undefined],
    ["slackline equipment", undefined],
  ])("reads %s", (text, id) => expect(findTool(text)?.id).toBe(id));
});

describe("reading invoices", () => {
  it("reads a dollar invoice from a real PDF", async () => {
    const { data, problems } = read(await pdfText(await pdf(sample("slack.pdf"))));
    expect(problems).toEqual([]);
    expect(data).toMatchObject({
      toolId: "slack",
      number: "SBIE-1000231",
      issuedOn: "2026-11-30",
      periodStart: "2026-11-30",
      periodEnd: "2026-12-29",
      currency: "USD",
      net: 29000,
      tax: 0,
      seats: 40,
    });
  });
  it("adds CGST and SGST, and finds both GSTINs", async () => {
    expect(read(await pdfText(await pdf(sample("freshdesk.pdf")))).data).toMatchObject({
      net: 1438800,
      tax: 258984,
      total: 1697784,
      seats: 12,
    });
    expect(read(await pdfText(await pdf(sample("google-workspace.pdf")))).data.gstins).toContain(COMPANY.gstin);
  });
  it("says what it could not read", async () => {
    const { problems } = read(await pdfText(await pdf(sample("miro.pdf"))));
    expect(problems).toEqual(["Could not read the invoice date", "Could not read the total"]);
  });
  it("does not take a paid balance or a tax line for the total", () => {
    const { data } = read("Zoom\nDate of issue 1 Dec 2026\nSubtotal $100.00\nTotal $118.00\nTotal tax $18.00\nAmount due $0.00");
    expect(data).toMatchObject({ net: 10000, tax: 1800, total: 11800 });
  });
  it("sends amounts that do not add up to a person", () => {
    const { problems } = read("Zoom\nDate of issue 1 Dec 2026\nSubtotal $100.00\nTax $18.00\nTotal $500.00");
    expect(problems).toEqual(["The amount before tax and the tax do not add up to the total"]);
  });
  it("sends an unclear date to a person, unless the invoice is Indian", () => {
    expect(read("Zoom\nInvoice date 03/04/2026\nTotal $10.00").problems).toEqual(["Could not read the invoice date"]);
    expect(read(`Keka\nGSTIN ${COMPANY.gstin}\nInvoice date 03/04/2026\nTotal INR 10.00`).data.issuedOn).toBe("2026-04-03");
  });
  it("stays fast on a hostile line", () => {
    const start = performance.now();
    read(wrapLines(`IGST ${"1".repeat(49_000)}x`));
    read(wrapLines(`Total ${"9 ".repeat(24_000)}x`));
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe("onlyPrinted", () => {
  it("drops what the invoice does not say", () => {
    expect(onlyPrinted("Total  USD 100.00", { total: "USD 100.00", tax: "USD 18.00", seats: " " })).toEqual({
      total: "USD 100.00",
      tax: null,
      seats: null,
    });
  });
});

describe("pdfText", () => {
  it("reports a damaged file", async () => {
    await expect(pdfText(Buffer.from("%PDF-1.7 broken"))).rejects.toThrow("damaged");
  });
  it("stops at the time limit", async () => {
    await expect(pdfText(await pdf(sample("slack.pdf")), { timeoutMs: 1 })).rejects.toThrow("too long");
  });
});
