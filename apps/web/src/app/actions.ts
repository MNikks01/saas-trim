"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { apiDelete, apiPost, apiPut, CreatedSchema, Id, SeatsSchema, StatementSchema } from "@/lib/api";
import { plural, toMinor } from "@/lib/format";

export type FormState = { error: string | null; done?: string };

const field = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === "string" ? v.trim() : "";
};
const files = (form: FormData) => form.getAll("file").filter((f): f is File => f instanceof File && f.size > 0);
const fail = (error: string): FormState => ({ error });

export async function uploadInvoices(_prev: FormState, form: FormData): Promise<FormState> {
  const chosen = files(form);
  if (!chosen.length) return fail("Choose at least one PDF");
  const errors: string[] = [];
  let added = 0;
  for (const f of chosen) {
    const pdf = Buffer.from(await f.arrayBuffer()).toString("base64");
    const res =
      f.size > 5_000_000 ? ({ ok: false, error: "larger than 5 MB" } as const) : await apiPost("/v1/invoices", { fileName: f.name, pdf });
    if (!res.ok) errors.push(`${f.name}: ${res.error}`);
    else if (CreatedSchema.parse(res.data).alreadyUploaded) errors.push(`${f.name}: already uploaded`);
    else added++;
  }
  revalidatePath("/", "layout");
  return { error: errors.join(". ") || null, ...(added ? { done: `${plural(added, "invoice")} added` } : {}) };
}

export async function correctInvoice(_prev: FormState, form: FormData): Promise<FormState> {
  const id = Id.parse(form.get("id"));
  const [net, tax, total] = [toMinor(field(form, "net")), toMinor(field(form, "tax")), toMinor(field(form, "total"))];
  if (net === null || tax === null || total === null) return fail("Write amounts as numbers, such as 1,234.50");
  const toolId = field(form, "toolId") || null;
  const res = await apiPut(`/v1/invoices/${id}`, {
    toolId,
    vendor: toolId ? null : field(form, "vendor") || null,
    number: field(form, "number") || null,
    issuedOn: field(form, "issuedOn"),
    periodStart: field(form, "periodStart") || null,
    periodEnd: field(form, "periodEnd") || null,
    currency: field(form, "currency"),
    net,
    tax,
    total,
    seats: field(form, "seats") ? Number(field(form, "seats")) : null,
  });
  if (!res.ok) return fail(res.error);
  revalidatePath("/", "layout");
  redirect("/invoices");
}

export async function deleteInvoice(form: FormData): Promise<void> {
  await apiDelete(`/v1/invoices/${Id.parse(form.get("id"))}`);
  revalidatePath("/", "layout");
  redirect("/invoices");
}

export async function saveSettings(_prev: FormState, form: FormData): Promise<FormState> {
  const rates = Object.fromEntries(["USD", "EUR", "GBP"].flatMap((c) => (field(form, c) ? [[c, Number(field(form, c))]] : [])));
  const res = await apiPut("/v1/settings", { gstin: field(form, "gstin") || null, rates });
  if (!res.ok) return fail(res.error);
  revalidatePath("/", "layout");
  return { error: null, done: "Saved" };
}

async function importCsv(form: FormData, path: string, done: (data: unknown) => string): Promise<FormState> {
  const [file] = files(form);
  if (!file) return fail("Choose a CSV file");
  if (file.size > 4_000_000) return fail("The file is larger than 4 MB. Export a shorter period");
  const res = await apiPost(path, { csv: await file.text() });
  if (!res.ok) return fail(res.error);
  revalidatePath("/", "layout");
  return { error: null, done: done(res.data) };
}

export const importStatement = async (_prev: FormState, form: FormData): Promise<FormState> =>
  importCsv(form, "/v1/statements", (data) => {
    const s = StatementSchema.parse(data);
    const unread = s.unreadable ? `. ${plural(s.unreadable, "row")} could not be read` : "";
    return `${plural(s.software, "software charge")} in ${plural(s.rows, "row")}, ${s.added} new${unread}. Nothing else was kept`;
  });

export const importSeats = async (_prev: FormState, form: FormData): Promise<FormState> =>
  importCsv(form, "/v1/seats", (data) => {
    const s = SeatsSchema.parse(data);
    const unknown = s.unknownTools.length ? `. Not in the catalogue: ${s.unknownTools.join(", ")}` : "";
    return `Seats counted for ${plural(s.seats.length, "tool")}. No names were kept${unknown}`;
  });

export async function clearImports(): Promise<void> {
  await apiDelete("/v1/imports");
  revalidatePath("/", "layout");
}
