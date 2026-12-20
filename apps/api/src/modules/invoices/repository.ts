import type pg from "pg";
import type { PageQuery } from "../../lib/params.js";
import type { Invoice } from "../report/report.js";
import type { InvoiceData } from "./extract.js";

export type Status = "queued" | "ready" | "review" | "failed";
export type ReadBy = "parser" | "claude" | "person";
export interface InvoiceJob {
  id: number;
  apiKeyId: number;
  pdf: Buffer | null;
  text: string | null;
  attempts: number;
}
export interface StoredInvoice extends InvoiceData {
  id: number;
  fileName: string;
  status: Status;
  problems: string[];
  readBy: ReadBy | null;
  createdAt: string;
}
export interface Outcome {
  status: Exclude<Status, "queued">;
  problems: string[];
  readBy: ReadBy | null;
  text: string | null;
  data: InvoiceData | null;
}

type Row = Omit<StoredInvoice, "id" | "net" | "tax" | "total" | "createdAt"> & {
  id: string;
  net: string | null;
  tax: string | null;
  total: string | null;
  createdAt: Date;
};
const FIELDS = `tool_id AS "toolId", vendor, number, issued_on::text AS "issuedOn", period_start::text AS "periodStart",
  period_end::text AS "periodEnd", currency, net, tax, total, seats, gstins`;
const COLUMNS = `id, file_name AS "fileName", status, problems, read_by AS "readBy", created_at AS "createdAt", ${FIELDS}`;
const num = (s: string | null) => (s === null ? null : Number(s));
const toInvoice = (r: Row): StoredInvoice => ({
  ...r,
  id: Number(r.id),
  net: num(r.net),
  tax: num(r.tax),
  total: num(r.total),
  createdAt: r.createdAt.toISOString(),
});

const SET = `status = $3, problems = $4, read_by = $5, tool_id = $6, vendor = $7, number = $8, issued_on = $9, period_start = $10,
  period_end = $11, currency = $12, net = $13, tax = $14, total = $15, seats = $16, gstins = $17`;
const values = (o: Omit<Outcome, "text">) => {
  const d = o.data;
  return [
    o.status,
    o.problems,
    o.readBy,
    ...[d?.toolId, d?.vendor, d?.number, d?.issuedOn, d?.periodStart, d?.periodEnd, d?.currency, d?.net, d?.tax, d?.total, d?.seats].map(
      (v) => v ?? null,
    ),
    d?.gstins ?? [],
  ];
};
/** The same invoice number from the same vendor is already there. */
export class DuplicateInvoice extends Error {}
const orDuplicate = (err: unknown): never => {
  if (typeof err === "object" && err !== null && "constraint" in err && err.constraint === "invoices_number_idx")
    throw new DuplicateInvoice();
  throw err;
};

export class InvoiceRepository {
  constructor(private readonly pool: pg.Pool) {}

  /** Returns the invoice that this file already is, if it was uploaded before. */
  async create(
    apiKeyId: number,
    f: { name: string; hash: string; pdf: Buffer | null; text: string | null },
  ): Promise<{ id: number; created: boolean }> {
    const { rows } = await this.pool.query<{ id: string }>(
      `INSERT INTO invoices (api_key_id, file_name, file_hash, pdf, text) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (api_key_id, file_hash) DO NOTHING RETURNING id`,
      [apiKeyId, f.name, f.hash, f.pdf, f.text],
    );
    if (rows[0]) return { id: Number(rows[0].id), created: true };
    const found = await this.pool.query<{ id: string }>("SELECT id FROM invoices WHERE api_key_id = $1 AND file_hash = $2", [
      apiKeyId,
      f.hash,
    ]);
    // Deleted between the two statements: the sender can simply try again.
    if (!found.rows[0]) throw Object.assign(new Error("The file is being deleted, try again"), { status: 409, expose: true });
    return { id: Number(found.rows[0].id), created: false };
  }

  async claim(limit: number, leaseMs: number): Promise<InvoiceJob[]> {
    const { rows } = await this.pool.query<Omit<InvoiceJob, "id" | "apiKeyId"> & { id: string; apiKeyId: string }>(
      `WITH due AS (
         SELECT id FROM invoices WHERE status = 'queued' AND run_after <= now() ORDER BY run_after LIMIT $1 FOR UPDATE SKIP LOCKED
       )
       UPDATE invoices i SET run_after = now() + make_interval(secs => $2::float8 / 1000), attempts = i.attempts + 1
       FROM due WHERE i.id = due.id RETURNING i.id, i.api_key_id AS "apiKeyId", i.pdf, i.text, i.attempts`,
      [limit, leaseMs],
    );
    return rows.map((r) => ({ ...r, id: Number(r.id), apiKeyId: Number(r.apiKeyId) }));
  }

  /** Stores the outcome once. A worker that lost its lease, or whose invoice was deleted, changes nothing and gets false. */
  async finish(job: InvoiceJob, o: Outcome): Promise<boolean> {
    const { rowCount } = await this.pool
      .query(`UPDATE invoices SET ${SET}, text = $18, pdf = NULL WHERE id = $1 AND attempts = $2 AND status = 'queued'`, [
        job.id,
        job.attempts,
        ...values(o),
        o.text,
      ])
      .catch(orDuplicate);
    return Boolean(rowCount);
  }

  async retry(job: InvoiceJob, inMs: number): Promise<void> {
    await this.pool.query(
      "UPDATE invoices SET run_after = now() + make_interval(secs => $3::float8 / 1000) WHERE id = $1 AND status = 'queued' AND attempts = $2",
      [job.id, job.attempts, inMs],
    );
  }

  /** A person's correction. Only for invoices that have been read. */
  async correct(apiKeyId: number, id: number, data: InvoiceData): Promise<boolean> {
    const { rowCount } = await this.pool
      .query(`UPDATE invoices SET ${SET} WHERE id = $1 AND api_key_id = $2 AND status <> 'queued'`, [
        id,
        apiKeyId,
        ...values({ status: "ready", problems: [], readBy: "person", data }),
      ])
      .catch(orDuplicate);
    return Boolean(rowCount);
  }

  async list(apiKeyId: number, page: PageQuery, status?: Status): Promise<{ invoices: StoredInvoice[]; total: number }> {
    const where = "api_key_id = $1 AND ($2::text IS NULL OR status = $2)";
    const [{ rows }, count] = await Promise.all([
      this.pool.query<Row>(`SELECT ${COLUMNS} FROM invoices WHERE ${where} ORDER BY id DESC LIMIT $3 OFFSET $4`, [
        apiKeyId,
        status ?? null,
        page.limit,
        page.offset,
      ]),
      this.pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM invoices WHERE ${where}`, [apiKeyId, status ?? null]),
    ]);
    return { invoices: rows.map(toInvoice), total: count.rows[0]!.n };
  }

  async get(apiKeyId: number, id: number): Promise<(StoredInvoice & { text: string | null }) | undefined> {
    const { rows } = await this.pool.query<Row & { text: string | null }>(
      `SELECT ${COLUMNS}, text FROM invoices WHERE id = $1 AND api_key_id = $2`,
      [id, apiKeyId],
    );
    return rows[0] && { ...toInvoice(rows[0]), text: rows[0].text };
  }

  async remove(apiKeyId: number, id: number): Promise<boolean> {
    const { rowCount } = await this.pool.query("DELETE FROM invoices WHERE id = $1 AND api_key_id = $2", [id, apiKeyId]);
    return Boolean(rowCount);
  }

  /** Complete invoices only; the table's own check guarantees that nothing here is null that must not be. */
  async forReport(apiKeyId: number, since: string): Promise<Invoice[]> {
    const { rows } = await this.pool.query<Omit<Invoice, "id" | "net" | "tax" | "total"> & Record<"id" | "net" | "tax" | "total", string>>(
      `SELECT id, ${FIELDS} FROM invoices WHERE api_key_id = $1 AND status = 'ready' AND issued_on >= $2`,
      [apiKeyId, since],
    );
    return rows.map((r) => ({ ...r, id: Number(r.id), net: Number(r.net), tax: Number(r.tax), total: Number(r.total) }));
  }

  async unfinished(apiKeyId: number): Promise<{ queued: number; review: number }> {
    const { rows } = await this.pool.query<{ queued: number; review: number }>(
      `SELECT count(*) FILTER (WHERE status = 'queued')::int AS queued, count(*) FILTER (WHERE status = 'review')::int AS review
       FROM invoices WHERE api_key_id = $1 AND status IN ('queued', 'review')`,
      [apiKeyId],
    );
    return rows[0]!;
  }

  async backlog(): Promise<number> {
    const { rows } = await this.pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM invoices WHERE status = 'queued' AND run_after <= now()",
    );
    return rows[0]!.n;
  }
}
