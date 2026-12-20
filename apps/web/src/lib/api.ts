import { z } from "zod";

const Env = z.object({
  API_URL: z.string().url().default("http://localhost:3000"),
  /** The company's API key. Read only on the server: pages and server actions call the API, the browser never does. */
  WEB_API_KEY: z.string().min(1).optional(),
});
const env = () => Env.parse({ API_URL: process.env.API_URL || undefined, WEB_API_KEY: process.env.WEB_API_KEY || undefined });

export const Id = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);

export const CURRENCIES = ["INR", "USD", "EUR", "GBP"] as const;
const Currency = z.enum(CURRENCIES);
export type Currency = z.infer<typeof Currency>;
export const STATUSES = ["queued", "ready", "review", "failed"] as const;
const Status = z.enum(STATUSES);
export type Status = z.infer<typeof Status>;

const InvoiceSchema = z.object({
  id: z.number(),
  fileName: z.string(),
  status: Status,
  problems: z.array(z.string()),
  readBy: z.enum(["parser", "claude", "person"]).nullable(),
  createdAt: z.string(),
  toolId: z.string().nullable(),
  vendor: z.string().nullable(),
  number: z.string().nullable(),
  issuedOn: z.string().nullable(),
  periodStart: z.string().nullable(),
  periodEnd: z.string().nullable(),
  currency: Currency.nullable(),
  net: z.number().nullable(),
  tax: z.number().nullable(),
  total: z.number().nullable(),
  seats: z.number().nullable(),
  gstins: z.array(z.string()),
});
export const InvoiceListSchema = z.object({ invoices: z.array(InvoiceSchema), total: z.number() });
export const InvoiceDetailSchema = InvoiceSchema.extend({ text: z.string().nullable() });
export type InvoiceDetail = z.infer<typeof InvoiceDetailSchema>;
export const CreatedSchema = z.object({ id: z.number(), alreadyUploaded: z.boolean() });
export const ToolsSchema = z.object({ tools: z.array(z.object({ id: z.string(), name: z.string() })) });
export type ToolName = z.infer<typeof ToolsSchema>["tools"][number];

const FindingKind = z.enum(["idle_seats", "overlap", "price_rise", "billed_twice", "gst_lost", "reverse_charge", "no_invoice"]);
export type FindingKind = z.infer<typeof FindingKind>;
export const ReportSchema = z.object({
  asOf: z.string(),
  monthlySpend: z.number(),
  monthlySaving: z.number(),
  gstAtRisk: z.number(),
  findings: z.array(
    z.object({ kind: FindingKind, title: z.string(), detail: z.string(), amount: z.number().nullable(), invoiceIds: z.array(z.number()) }),
  ),
  tools: z.array(
    z.object({
      key: z.string(),
      name: z.string(),
      category: z.string().nullable(),
      monthly: z.number(),
      currency: Currency,
      monthlyInr: z.number().nullable(),
      monthAssumed: z.boolean(),
      from: z.enum(["invoice", "card"]),
      seats: z.number().nullable(),
      active: z.number().nullable(),
      invoiceIds: z.array(z.number()),
    }),
  ),
  missingRates: z.array(Currency),
  needsGstin: z.boolean(),
  queued: z.number(),
  review: z.number(),
});
export const SettingsSchema = z.object({
  gstin: z.string().nullable(),
  rates: z.object({ USD: z.number().optional(), EUR: z.number().optional(), GBP: z.number().optional() }),
});
export type Settings = z.infer<typeof SettingsSchema>;
export const StatementSchema = z.object({ rows: z.number(), software: z.number(), added: z.number(), unreadable: z.number() });
export const SeatsSchema = z.object({
  seats: z.array(z.object({ toolId: z.string(), assigned: z.number(), active: z.number() })),
  unknownTools: z.array(z.string()),
});

const ErrorBody = z.object({
  error: z.string(),
  issues: z.object({ formErrors: z.array(z.string()), fieldErrors: z.record(z.string(), z.array(z.string())) }).optional(),
});

export class NotConfigured extends Error {}
export const configured = () => Boolean(env().WEB_API_KEY);

async function call(path: string, init: RequestInit, fetchImpl: typeof fetch): Promise<Response> {
  const { API_URL, WEB_API_KEY } = env();
  if (!WEB_API_KEY) throw new NotConfigured("WEB_API_KEY is not set");
  return fetchImpl(new URL(path, API_URL), {
    ...init,
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
    headers: { authorization: `Bearer ${WEB_API_KEY}`, "content-type": "application/json", ...init.headers },
  });
}

/** Server-side GET validated against the contract above, so API drift fails here, not as a broken page. Null on 404. */
export async function apiGet<T>(path: string, schema: z.ZodType<T>, fetchImpl: typeof fetch = fetch): Promise<T | null> {
  const res = await call(path, {}, fetchImpl);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`API ${res.status} for ${path}`);
  return schema.parse(await res.json());
}

type Written = { ok: true; data: unknown } | { ok: false; error: string };
export const apiPost = (path: string, body: unknown, fetchImpl: typeof fetch = fetch) => send("POST", path, body, fetchImpl);
export const apiPut = (path: string, body: unknown, fetchImpl: typeof fetch = fetch) => send("PUT", path, body, fetchImpl);
export const apiDelete = (path: string, fetchImpl: typeof fetch = fetch) => send("DELETE", path, undefined, fetchImpl);

/** A write for server actions. A 4xx comes back as its message so the form can show it; 5xx throws. */
async function send(method: "POST" | "PUT" | "DELETE", path: string, body: unknown, fetchImpl: typeof fetch): Promise<Written> {
  const res = await call(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, fetchImpl);
  if (res.ok) return { ok: true, data: res.status === 204 ? null : await res.json() };
  if (res.status >= 500) throw new Error(`API ${res.status} for ${path}`);
  const parsed = ErrorBody.safeParse(await res.json().catch(() => null));
  if (!parsed.success) return { ok: false, error: `Request failed (${res.status})` };
  // A validation 400 names the fields at fault, e.g. "gstin: Invalid".
  const { error, issues } = parsed.data;
  const details = [...(issues?.formErrors ?? []), ...Object.entries(issues?.fieldErrors ?? {}).map(([f, ms]) => `${f}: ${ms.join(", ")}`)];
  return { ok: false, error: details.length ? details.join("; ") : error };
}
