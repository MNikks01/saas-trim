import type { Metadata } from "next";
import Link from "next/link";
import { apiGet, configured, InvoiceListSchema, STATUSES } from "@/lib/api";
import { day, money } from "@/lib/format";
import { AutoRefresh, UploadForm } from "../forms";
import { Empty, NeedsKey, pageOf, Pages, StatusBadge, Table, Td } from "../ui";

export const metadata: Metadata = { title: "Invoices" };
const PAGE = 20;
const FILTERS = [
  ["", "All"],
  ["review", "Needs you"],
  ["failed", "Not used"],
] as const;

export default async function Invoices({ searchParams }: { searchParams: Promise<{ page?: string; status?: string }> }) {
  if (!configured()) return <NeedsKey />;
  const q = await searchParams;
  const page = pageOf(q.page);
  const status = STATUSES.find((s) => s === q.status) ?? "";
  const filter = status ? `&status=${status}` : "";
  const { invoices, total } = (await apiGet(`/v1/invoices?limit=${PAGE}&offset=${(page - 1) * PAGE}${filter}`, InvoiceListSchema)) ?? {
    invoices: [],
    total: 0,
  };
  return (
    <div className="space-y-6">
      {invoices.some((i) => i.status === "queued") ? <AutoRefresh seconds={2} /> : null}
      <h1 className="text-2xl font-semibold">Invoices</h1>
      <UploadForm />
      <nav aria-label="Filter" className="flex gap-4 text-sm">
        {FILTERS.map(([value, label]) => (
          <Link
            key={label}
            href={value ? `/invoices?status=${value}` : "/invoices"}
            aria-current={value === status ? "page" : undefined}
            className={value === status ? "font-semibold" : "text-zinc-600 hover:underline dark:text-zinc-400"}
          >
            {label}
          </Link>
        ))}
      </nav>
      <Table
        head={["Invoice", "Date", "Total", "Status"]}
        {...(invoices.length ? {} : { empty: <Empty cols={4}>No invoices here.</Empty> })}
      >
        {invoices.map((i) => (
          <tr key={i.id}>
            <Td className="min-w-48 break-words">
              <Link href={`/invoices/${i.id}`} className="font-medium underline-offset-2 hover:underline">
                {i.vendor ?? i.fileName}
              </Link>
              <span className="block text-xs text-zinc-600 dark:text-zinc-400">{i.number ?? i.fileName}</span>
            </Td>
            <Td className="whitespace-nowrap">{i.issuedOn ? day(i.issuedOn) : "?"}</Td>
            <Td className="whitespace-nowrap tabular-nums">{i.total !== null && i.currency ? money(i.total, i.currency) : "?"}</Td>
            <Td>
              <StatusBadge status={i.status} />
              {i.problems.map((p) => (
                <span key={p} className="mt-1 block text-xs text-zinc-600 dark:text-zinc-400">
                  {p}
                </span>
              ))}
            </Td>
          </tr>
        ))}
      </Table>
      <Pages page={page} size={PAGE} total={total} href={(p) => `/invoices?page=${p}${filter}`} />
    </div>
  );
}
