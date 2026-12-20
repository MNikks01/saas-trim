import { createHash } from "node:crypto";
import express, { Router, type RequestHandler } from "express";
import { z } from "zod";
import { IdParams, PageQuery } from "../../lib/params.js";
import { CATALOGUE, toolById } from "../catalogue/catalogue.js";
import { CURRENCIES, problemsOf, type InvoiceData } from "./extract.js";
import { DuplicateInvoice, type InvoiceRepository } from "./repository.js";

export const MAX_PDF = 5_000_000;
const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\x00-\x1f\x7f]*$/, "must be one line of text");
const Upload = z
  .object({
    fileName: line(200),
    /** Base64 of a PDF, or the text of an invoice that came as an email. */
    pdf: z
      .base64()
      .max(Math.ceil(MAX_PDF / 3) * 4)
      .optional(),
    text: z
      .string()
      .trim()
      .min(1)
      .max(50_000)
      .refine((s) => !s.includes("\0"), "is not text")
      .optional(),
  })
  .refine((b) => (b.pdf === undefined) !== (b.text === undefined), "Send either pdf or text");
const Amount = z.number().int().min(0).max(100_000_000_000);
const Correction = z
  .object({
    toolId: z
      .string()
      .refine((id) => toolById(id) !== undefined, "is not in the catalogue")
      .nullable(),
    /** Only for a tool that is not in the catalogue. */
    vendor: line(120).nullable(),
    number: line(60).nullable(),
    issuedOn: z.iso.date(),
    periodStart: z.iso.date().nullable(),
    periodEnd: z.iso.date().nullable(),
    currency: z.enum(CURRENCIES),
    net: Amount,
    tax: Amount,
    total: Amount,
    seats: z.number().int().min(1).max(100_000).nullable(),
  })
  .refine((c) => c.toolId !== null || c.vendor !== null, "Choose a tool or name the vendor")
  .refine((c) => (c.periodStart === null) === (c.periodEnd === null), "Give both ends of the period, or neither")
  .refine((c) => !c.periodStart || !c.periodEnd || c.periodStart < c.periodEnd, "The period ends before it starts");
const ListQuery = PageQuery.extend({ status: z.enum(["queued", "ready", "review", "failed"]).optional() });

export function invoiceRoutes(deps: { repo: InvoiceRepository; authenticate: RequestHandler; limit: RequestHandler }): Router {
  const { repo, authenticate, limit } = deps;
  const router = Router();
  const missing = { error: "Invoice not found" };

  router.get("/v1/tools", authenticate, (_req, res) => void res.json({ tools: CATALOGUE.map(({ id, name }) => ({ id, name })) }));

  // The large parser runs only for callers with a key and within the limit.
  router.post("/v1/invoices", authenticate, limit, express.json({ limit: "7mb" }), async (req, res) => {
    const body = Upload.parse(req.body);
    const pdf = body.pdf === undefined ? null : Buffer.from(body.pdf, "base64");
    if (pdf && !pdf.subarray(0, 1024).includes("%PDF-")) return void res.status(400).json({ error: "The file is not a PDF" });
    const hash = createHash("sha256")
      .update(pdf ?? body.text ?? "")
      .digest("hex");
    const { id, created } = await repo.create(res.locals.apiKeyId!, { name: body.fileName, hash, pdf, text: body.text ?? null });
    res.status(created ? 202 : 200).json({ id, alreadyUploaded: !created });
  });

  router.get("/v1/invoices", authenticate, async (req, res) => {
    const { status, ...page } = ListQuery.parse(req.query);
    res.json(await repo.list(res.locals.apiKeyId!, page, status));
  });

  router.get("/v1/invoices/:id", authenticate, async (req, res) => {
    const invoice = await repo.get(res.locals.apiKeyId!, IdParams.parse(req.params).id);
    if (!invoice) return void res.status(404).json(missing);
    res.json(invoice);
  });

  router.put("/v1/invoices/:id", authenticate, express.json({ limit: "10kb" }), async (req, res) => {
    const { id } = IdParams.parse(req.params);
    const c = Correction.parse(req.body);
    const before = await repo.get(res.locals.apiKeyId!, id);
    if (!before) return void res.status(404).json(missing);
    if (before.status === "queued") return void res.status(409).json({ error: "The invoice is still being read" });
    const data: InvoiceData = { ...c, vendor: toolById(c.toolId)?.name ?? c.vendor, gstins: before.gstins };
    const [problem] = problemsOf(data);
    if (problem) return void res.status(400).json({ error: problem });
    try {
      await repo.correct(res.locals.apiKeyId!, id, data);
    } catch (err) {
      if (!(err instanceof DuplicateInvoice)) throw err;
      return void res.status(409).json({ error: `Invoice ${c.number} from ${data.vendor} is already there` });
    }
    res.json(await repo.get(res.locals.apiKeyId!, id));
  });

  router.delete("/v1/invoices/:id", authenticate, async (req, res) => {
    if (!(await repo.remove(res.locals.apiKeyId!, IdParams.parse(req.params).id))) return void res.status(404).json(missing);
    res.status(204).end();
  });
  return router;
}
