import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { apiGet, configured, Id, InvoiceDetailSchema, ToolsSchema } from "@/lib/api";
import { quiet } from "@/lib/styles";
import { deleteInvoice } from "../../actions";
import { AutoRefresh, InvoiceForm } from "../../forms";
import { NeedsKey, StatusBadge } from "../../ui";

export const metadata: Metadata = { title: "Invoice" };
const READ_BY = { parser: "Read by the parser", claude: "Read by Claude, each value found in the text", person: "Completed by a person" };

export default async function Invoice({ params }: { params: Promise<{ id: string }> }) {
  if (!configured()) return <NeedsKey />;
  const id = Id.safeParse((await params).id);
  const [invoice, tools] = id.success
    ? await Promise.all([apiGet(`/v1/invoices/${id.data}`, InvoiceDetailSchema), apiGet("/v1/tools", ToolsSchema)])
    : [null, null];
  if (!invoice || !tools) notFound();
  const queued = invoice.status === "queued";
  return (
    <div className="space-y-6">
      {queued ? <AutoRefresh seconds={2} /> : null}
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold break-words">{invoice.vendor ?? invoice.fileName}</h1>
        <p className="flex flex-wrap items-center gap-2 text-sm text-zinc-600 dark:text-zinc-400">
          <StatusBadge status={invoice.status} />
          {invoice.readBy ? READ_BY[invoice.readBy] : null}
          <span className="break-all">{invoice.fileName}</span>
        </p>
        {invoice.problems.length ? (
          <ul className="text-sm text-amber-900 dark:text-amber-300">
            {invoice.problems.map((p) => (
              <li key={p}>{p}.</li>
            ))}
          </ul>
        ) : null}
      </div>
      {queued ? (
        <p className="text-sm">The invoice is being read.</p>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-2">
          <section className="space-y-2">
            <h2 className="font-semibold">What counts in the report</h2>
            <InvoiceForm invoice={invoice} tools={tools.tools} />
          </section>
          <section className="space-y-2">
            <h2 className="font-semibold">What the file says</h2>
            <pre className="max-h-[32rem] overflow-auto rounded-lg border border-zinc-200 p-4 text-xs whitespace-pre-wrap dark:border-zinc-800">
              {invoice.text || "No text could be read from this file."}
            </pre>
            <p className="text-xs text-zinc-600 dark:text-zinc-400">
              GSTINs found: {invoice.gstins.length ? invoice.gstins.join(", ") : "none"}
            </p>
          </section>
        </div>
      )}
      <details className="text-sm">
        <summary className="cursor-pointer">Delete this invoice</summary>
        <form action={deleteInvoice} className="pt-2">
          <input type="hidden" name="id" value={invoice.id} />
          <button className={quiet}>Delete for good</button>
        </form>
      </details>
    </div>
  );
}
