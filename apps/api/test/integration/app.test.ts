import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { COMPANY, pdf, samples, seatExport, statement, type Sample } from "../../demo/samples.ts";
import { buildApp } from "../../src/app.js";
import { loadConfig, type Config } from "../../src/config.js";
import { todayInIndia } from "../../src/lib/dates.js";
import { createMetrics } from "../../src/lib/metrics.js";
import { migrate } from "../../src/lib/migrate.js";
import { ApiKeyRepository } from "../../src/modules/auth/repository.js";
import type { Printed } from "../../src/modules/invoices/extract.js";
import { InvoiceRepository, type StoredInvoice } from "../../src/modules/invoices/repository.js";
import { runInvoice } from "../../src/modules/invoices/run.js";
import { LlmError, noLlm, type Llm } from "../../src/modules/llm/claude.js";
import type { Report } from "../../src/modules/report/report.js";
import { inject } from "../inject.js";

const adminUrl = process.env.DATABASE_URL;
const dbName = `saastrim_test_${process.pid}_${Date.now()}`;
const today = todayInIndia();
const bills = new Map(samples(today).map((s) => [s.fileName, s]));
const SLACK = "Slack\nInvoice number S-1\nDate of issue 1 Dec 2026\n10 seats\nTotal $100.00";
const CORRECTION = {
  toolId: "miro",
  vendor: null,
  number: "MR-1",
  issuedOn: today,
  periodStart: null,
  periodEnd: null,
  currency: "USD",
  net: 10_000,
  tax: 0,
  total: 10_000,
  seats: 10,
};

describe.skipIf(!adminUrl)("saas-trim (Postgres, stubbed Claude)", () => {
  let admin: pg.Pool;
  let pool: pg.Pool;
  let config: Config;
  let app: ReturnType<typeof buildApp>;
  let key: string;
  let otherKey: string;

  const send = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object, k = key) =>
    inject(app, { method, url, headers: { authorization: `Bearer ${k}` }, ...(payload ? { payload } : {}) });
  const invoice = async (id: number) => (await send("GET", `/v1/invoices/${id}`)).json() as StoredInvoice & { text: string };
  const report = async (k = key) => (await send("GET", "/v1/report", undefined, k)).json() as Report & { queued: number; review: number };
  const work = async (llm: Llm = noLlm, signal?: AbortSignal) => {
    const repo = new InvoiceRepository(pool);
    for (const job of await repo.claim(50, 60_000))
      await runInvoice(job, {
        repo,
        llm,
        metrics: createMetrics(),
        log: { warn() {} },
        maxAttempts: 3,
        random: () => 0,
        ...(signal ? { signal } : {}),
      });
  };
  const upload = async (body: { text: string } | Sample, llm?: Llm) => {
    const payload =
      "text" in body ? { fileName: "mail.txt", text: body.text } : { fileName: body.fileName, pdf: (await pdf(body)).toString("base64") };
    const res = await send("POST", "/v1/invoices", payload);
    expect(res.statusCode).toBe(202);
    await work(llm);
    return invoice((res.json() as { id: number }).id);
  };
  const claude = (found: Printed): Llm => ({ enabled: true, readInvoice: () => Promise.resolve(found) });
  const broken = (retryable: boolean): Llm => ({ enabled: true, readInvoice: () => Promise.reject(new LlmError("down", retryable)) });

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: adminUrl });
    await admin.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(adminUrl!);
    url.pathname = `/${dbName}`;
    config = loadConfig({
      DATABASE_URL: url.toString(),
      LOG_LEVEL: "silent",
      UPLOAD_RATE_LIMIT_PER_MINUTE: "500",
      RATE_LIMIT_PER_MINUTE: "5000",
    });
    pool = new pg.Pool({ connectionString: url.toString() });
    // pool.end() returns before its last sockets close, and DROP DATABASE then cuts them off.
    pool.on("error", () => {});
    await Promise.all([migrate(pool), migrate(pool)]);
    app = buildApp({ config, pool, metrics: createMetrics(), isShuttingDown: () => false });
    const keys = new ApiKeyRepository(pool);
    key = await keys.create("test");
    otherKey = await keys.create("other");
  });
  beforeEach(() => pool.query("TRUNCATE invoices, charges, seats, settings RESTART IDENTITY"));
  afterAll(async () => {
    await pool.end();
    await admin.query(`DROP DATABASE ${dbName} WITH (FORCE)`);
    await admin.end();
  });

  describe("main flow", () => {
    it("turns bills, a statement and a seat export into a report", async () => {
      expect((await send("PUT", "/v1/settings", { gstin: COMPANY.gstin.toLowerCase(), rates: { USD: 90 } })).statusCode).toBe(200);
      for (const s of bills.values())
        expect((await send("POST", "/v1/invoices", { fileName: s.fileName, pdf: (await pdf(s)).toString("base64") })).statusCode).toBe(202);
      expect((await report()).queued).toBe(bills.size);
      await work();
      expect((await send("POST", "/v1/statements", { csv: statement(today) })).json()).toEqual({
        rows: 6,
        software: 3,
        added: 3,
        unreadable: 0,
      });
      expect((await send("POST", "/v1/seats", { csv: seatExport(today) })).json()).toMatchObject({ unknownTools: [], asOf: today });

      const r = await report();
      expect(r).toMatchObject({ queued: 0, review: 1, needsGstin: false, missingRates: [] });
      expect(r.findings.map((f) => [f.kind, f.title])).toEqual([
        ["overlap", "Slack: Google Workspace already includes team chat"],
        ["overlap", "Zoom: Google Workspace already includes video meetings"],
        ["overlap", "ClickUp and Asana do the same job"],
        ["idle_seats", "13 idle seats in Slack"],
        ["idle_seats", "5 idle seats in Freshdesk"],
        ["idle_seats", "4 idle seats in Google Workspace"],
        ["gst_lost", "1 invoice from Zoom without your GSTIN"],
        ["gst_lost", "1 invoice from Freshdesk without your GSTIN"],
        ["price_rise", "Figma costs 33% more a seat"],
        ["no_invoice", "1 card charge for Asana without an invoice"],
        ["no_invoice", "1 card charge for ClickUp without an invoice"],
        ["no_invoice", "1 card charge for Calendly without an invoice"],
        ["reverse_charge", "3 invoices from abroad without GST"],
      ]);
      // Slack 26,100 + Zoom 19,500 + ClickUp 6,300 + Freshdesk 5 of 12 seats + Workspace 4 of 45. Slack's idle seats are inside its own 26,100.
      expect(r.monthlySaving).toBe(2_610_000 + 1_950_000 + 630_000 + 599_500 + 345_600);
      expect(r.gstAtRisk).toBe(351_000 + 258_984);
      expect(await report(otherKey)).toMatchObject({ tools: [], findings: [] });
    });
  });

  describe("invoices", () => {
    it("reads a PDF, then drops the file and keeps the text", async () => {
      const i = await upload(bills.get("zoom.pdf")!);
      expect(i).toMatchObject({ status: "ready", readBy: "parser", toolId: "zoom", tax: 351_000, gstins: ["9917USA29000OS1"] });
      expect(i.text).toContain("Zoom Workplace Pro");
      expect((await pool.query("SELECT pdf FROM invoices")).rows).toEqual([{ pdf: null }]);
    });
    it("takes the same file once, also when sent at the same time", async () => {
      const all = await Promise.all(Array.from({ length: 5 }, () => send("POST", "/v1/invoices", { fileName: "a.txt", text: SLACK })));
      expect(all.map((r) => r.statusCode).sort()).toEqual([200, 200, 200, 200, 202]);
      expect(new Set(all.map((r) => (r.json() as { id: number }).id)).size).toBe(1);
    });
    it("does not count the same invoice number twice", async () => {
      await upload({ text: SLACK });
      const copy = await upload({ text: `${SLACK}\nCopy` });
      expect(copy).toMatchObject({ status: "failed", problems: ["Invoice S-1 from Slack is already there"] });
      expect((await report()).tools).toHaveLength(1);
    });
    it("asks a person when the parser can't finish, and takes the correction", async () => {
      const i = await upload(bills.get("miro.pdf")!);
      expect(i).toMatchObject({ status: "review", problems: ["Could not read the invoice date", "Could not read the total"] });
      const url = `/v1/invoices/${i.id}`;
      expect((await send("PUT", url, { ...CORRECTION, total: 99_999 })).json()).toEqual({
        error: "The amount before tax and the tax do not add up to the total",
      });
      expect((await send("PUT", url, { ...CORRECTION, toolId: "nope" })).statusCode).toBe(400);
      expect((await send("PUT", url, { ...CORRECTION, periodStart: today })).statusCode).toBe(400);
      expect((await send("PUT", url, CORRECTION)).json()).toMatchObject({
        status: "ready",
        readBy: "person",
        vendor: "Miro",
        problems: [],
      });
    });
    it("refuses a correction that repeats another invoice, or comes before the file was read", async () => {
      await upload({ text: SLACK });
      const i = await upload(bills.get("miro.pdf")!);
      expect((await send("PUT", `/v1/invoices/${i.id}`, { ...CORRECTION, toolId: "slack", number: "S-1" })).statusCode).toBe(409);
      const { id } = (await send("POST", "/v1/invoices", { fileName: "b.txt", text: "something else entirely" })).json() as { id: number };
      expect((await send("PUT", `/v1/invoices/${id}`, CORRECTION)).statusCode).toBe(409);
    });
    it("says why a file could not be used", async () => {
      const damaged = await send("POST", "/v1/invoices", { fileName: "x.pdf", pdf: Buffer.from("%PDF-1.7 nothing").toString("base64") });
      const empty = await send("POST", "/v1/invoices", { fileName: "scan.pdf", pdf: (await pdf({ rows: [] })).toString("base64") });
      await work();
      expect((await invoice((damaged.json() as { id: number }).id)).problems[0]).toContain("damaged");
      expect((await invoice((empty.json() as { id: number }).id)).problems[0]).toContain("scan");
    });
    it("lists, filters, pages and deletes", async () => {
      await upload({ text: SLACK });
      const { id } = await upload(bills.get("miro.pdf")!);
      expect((await send("GET", "/v1/invoices?status=review")).json()).toMatchObject({ total: 1, invoices: [{ id }] });
      expect(((await send("GET", "/v1/invoices?limit=1&offset=1")).json() as { invoices: unknown[] }).invoices).toHaveLength(1);
      expect((await send("GET", "/v1/invoices?limit=101")).statusCode).toBe(400);
      expect((await send("DELETE", `/v1/invoices/${id}`)).statusCode).toBe(204);
      expect((await send("DELETE", `/v1/invoices/${id}`)).statusCode).toBe(404);
    });
    it.each([
      ["neither file nor text", { fileName: "a" }],
      ["both", { fileName: "a", text: "x", pdf: "JVBERi0=" }],
      ["not base64", { fileName: "a", pdf: "%%%" }],
      ["not a PDF", { fileName: "a", pdf: Buffer.from("hello").toString("base64") }],
      ["a null byte", { fileName: "a", text: "a\0b" }],
    ])("refuses %s", async (_name, body) => expect((await send("POST", "/v1/invoices", body)).statusCode).toBe(400));
    it("refuses a body over the limit", async () => {
      expect((await send("POST", "/v1/invoices", { fileName: "a", text: "x".repeat(7_500_000) })).statusCode).toBe(413);
    });
  });

  describe("Claude", () => {
    const miro = () => bills.get("miro.pdf")!;
    it("finishes what the parser could not", async () => {
      const text = "Miro\nCharged on 1 Dec 2026\nWe charged USD 100.00";
      const i = await upload({ text }, claude({ issuedOn: "1 Dec 2026", currency: "USD", total: "USD 100.00" }));
      expect(i).toMatchObject({ status: "ready", readBy: "claude", issuedOn: "2026-12-01", total: 10_000 });
    });
    it("is not believed when the invoice does not say it", async () => {
      const i = await upload(miro(), claude({ issuedOn: "1 Dec 2026", total: "USD 900.00" }));
      expect(i).toMatchObject({ status: "review", total: null });
    });
    it("is not asked when the parser is sure", async () => {
      expect(await upload({ text: SLACK }, broken(false))).toMatchObject({ status: "ready", readBy: "parser" });
    });
    it("is tried again while it is down, then a person takes over", async () => {
      const { id } = await upload(miro(), broken(true));
      for (let n = 2; n <= 3; n++) {
        expect((await invoice(id)).status).toBe("queued");
        await pool.query("UPDATE invoices SET run_after = now()");
        await work(broken(true));
      }
      expect((await invoice(id)).status).toBe("review");
    });
    it("puts the invoice back when the worker stops", async () => {
      const { id } = (await send("POST", "/v1/invoices", { fileName: "m.pdf", pdf: (await pdf(miro())).toString("base64") })).json() as {
        id: number;
      };
      await work(broken(true), AbortSignal.abort());
      const { rows } = await pool.query<{ due: boolean }>("SELECT run_after <= now() AS due FROM invoices WHERE id = $1", [id]);
      expect(rows[0]!.due).toBe(true);
    });
  });

  describe("queue", () => {
    it("gives each invoice to one worker, and ignores one that lost its lease", async () => {
      for (let n = 0; n < 6; n++) await send("POST", "/v1/invoices", { fileName: "a", text: `${SLACK} ${n}` });
      const repo = new InvoiceRepository(pool);
      const [a, b] = await Promise.all([repo.claim(4, 60_000), repo.claim(4, 60_000)]);
      expect(new Set([...a, ...b].map((j) => j.id)).size).toBe(a.length + b.length);
      const old = a[0]!;
      await pool.query("UPDATE invoices SET run_after = now()");
      const again = (await repo.claim(50, 60_000)).find((j) => j.id === old.id)!;
      expect(again.attempts).toBe(old.attempts + 1);
      const outcome = { status: "failed" as const, problems: ["x"], readBy: null, text: "x", data: null };
      expect(await repo.finish(old, outcome)).toBe(false);
      expect(await repo.finish(again, outcome)).toBe(true);
    });
    it("gives up on a file that keeps stopping the worker", async () => {
      const { id } = (await send("POST", "/v1/invoices", { fileName: "a", text: SLACK })).json() as { id: number };
      await pool.query("UPDATE invoices SET attempts = 3");
      await work();
      expect(await invoice(id)).toMatchObject({ status: "failed" });
    });
  });

  describe("statements and seats", () => {
    it("counts an overlapping statement once, and two equal charges twice", async () => {
      const row = `${today},FIGMA,10\n`;
      const csv = `Date,Details,Amount\n${row}${row}`;
      expect((await send("POST", "/v1/statements", { csv })).json()).toMatchObject({ added: 2 });
      expect((await send("POST", "/v1/statements", { csv: `${csv}${today},MIRO,5` })).json()).toMatchObject({ added: 1 });
    });
    it("stores no names, and clears on request", async () => {
      await send("POST", "/v1/seats", { csv: "App,Email,Last active\nSlack,priya@example.com,never" });
      expect(JSON.stringify((await pool.query("SELECT * FROM seats")).rows)).not.toContain("priya");
      expect((await send("DELETE", "/v1/imports")).statusCode).toBe(204);
      expect((await pool.query("SELECT * FROM seats")).rows).toEqual([]);
    });
    it("explains a file it can't read", async () => {
      const res = await send("POST", "/v1/seats", { csv: "a,b\n1,2" });
      expect([res.statusCode, res.json()]).toEqual([400, { error: "No header row with the columns tool, person, last" }]);
    });
  });

  describe("access", () => {
    it("needs a valid key", async () => {
      for (const url of ["/v1/report", "/v1/invoices", "/v1/invoices/1", "/v1/settings", "/v1/tools"]) {
        expect((await inject(app, url)).statusCode).toBe(401);
        expect((await send("GET", url, undefined, "trim_wrong")).statusCode).toBe(401);
      }
      expect((await send("POST", "/v1/invoices", { fileName: "a", text: "b" }, "trim_wrong")).statusCode).toBe(401);
      expect((await send("POST", "/v1/statements", { csv: "a" }, "trim_wrong")).statusCode).toBe(401);
    });
    it("keeps companies apart", async () => {
      const { id } = await upload({ text: SLACK });
      expect((await send("GET", `/v1/invoices/${id}`, undefined, otherKey)).statusCode).toBe(404);
      expect((await send("PUT", `/v1/invoices/${id}`, CORRECTION, otherKey)).statusCode).toBe(404);
      expect((await send("DELETE", `/v1/invoices/${id}`, undefined, otherKey)).statusCode).toBe(404);
      expect((await send("GET", "/v1/invoices", undefined, otherKey)).json()).toEqual({ invoices: [], total: 0 });
      expect((await send("POST", "/v1/invoices", { fileName: "a", text: SLACK }, otherKey)).statusCode).toBe(202);
    });
    it("limits uploads per key", async () => {
      const strict = buildApp({
        config: { ...config, UPLOAD_RATE_LIMIT_PER_MINUTE: 1 },
        pool,
        metrics: createMetrics(),
        isShuttingDown: () => false,
      });
      const post = (k: string) =>
        inject(strict, {
          method: "POST",
          url: "/v1/invoices",
          headers: { authorization: `Bearer ${k}` },
          payload: { fileName: "a", text: "b" },
        });
      expect([(await post(key)).statusCode, (await post(key)).statusCode, (await post(otherKey)).statusCode]).toEqual([202, 429, 202]);
    });
    it("gives no origin access by default", async () => {
      const res = await inject(app, { url: "/healthz", headers: { origin: "https://evil.example" } });
      expect(res.headers["access-control-allow-origin"]).toBeUndefined();
    });
  });

  describe("settings and service", () => {
    it("refuses a GSTIN with a typing mistake, and unknown currencies", async () => {
      expect((await send("PUT", "/v1/settings", { gstin: "27AAAAA0000A1Z5", rates: {} })).statusCode).toBe(400);
      expect((await send("PUT", "/v1/settings", { gstin: null, rates: { JPY: 1 } })).statusCode).toBe(400);
      expect((await send("GET", "/v1/settings")).json()).toEqual({ gstin: null, rates: {} });
    });
    it("is ready, unless it is stopping or the database is gone", async () => {
      expect((await inject(app, "/readyz")).statusCode).toBe(200);
      const stopping = buildApp({ config, pool, metrics: createMetrics(), isShuttingDown: () => true });
      expect((await inject(stopping, "/readyz")).statusCode).toBe(503);
      const dead = new pg.Pool({ connectionString: "postgres://x:x@127.0.0.1:1/x", connectionTimeoutMillis: 500 });
      const down = buildApp({ config, pool: dead, metrics: createMetrics(), isShuttingDown: () => false });
      expect((await inject(down, "/readyz")).statusCode).toBe(503);
      const res = await inject(down, { url: "/v1/report", headers: { authorization: `Bearer ${key}` } });
      expect([res.statusCode, res.json()]).toEqual([500, { error: "Internal Server Error" }]);
      await dead.end();
    });
    it("answers bad requests clearly", async () => {
      expect((await send("GET", "/v1/nothing")).statusCode).toBe(404);
      expect((await send("GET", "/v1/invoices/abc")).statusCode).toBe(400);
      const res = await inject(app, { url: "/healthz", headers: { "x-request-id": "abc-1" } });
      expect(res.headers["x-request-id"]).toBe("abc-1");
      expect((await inject(app, "/metrics")).body).toContain("http_request_duration");
    });
  });
});
