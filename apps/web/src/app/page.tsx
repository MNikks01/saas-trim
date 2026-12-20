import Link from "next/link";
import { apiGet, configured, ReportSchema, type FindingKind } from "@/lib/api";
import { day, money, plural, rupees } from "@/lib/format";
import { AutoRefresh } from "./forms";
import { Badge, Empty, NeedsKey, Table, Td } from "./ui";

const KIND: Record<FindingKind, { label: string; tone: "warn" | "bad" | "neutral"; per: string }> = {
  overlap: { label: "Overlap", tone: "warn", per: "a month" },
  idle_seats: { label: "Idle seats", tone: "warn", per: "a month" },
  gst_lost: { label: "GST credit", tone: "bad", per: "GST paid" },
  billed_twice: { label: "Two bills", tone: "warn", per: "a month" },
  price_rise: { label: "Price", tone: "neutral", per: "more a month" },
  no_invoice: { label: "No invoice", tone: "neutral", per: "paid by card" },
  reverse_charge: { label: "Reverse charge", tone: "neutral", per: "to check" },
};

const Figure = ({ name, value, note }: { name: string; value: string; note: string }) => (
  <div className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
    <h2 className="text-sm text-zinc-600 dark:text-zinc-400">{name}</h2>
    <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
    <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">{note}</p>
  </div>
);
const link = "underline underline-offset-2";

export default async function Home() {
  if (!configured()) return <NeedsKey />;
  const r = await apiGet("/v1/report", ReportSchema);
  if (!r) throw new Error("The API has no report");
  return (
    <div className="space-y-8">
      {r.queued ? <AutoRefresh seconds={2} /> : null}
      <div>
        <h1 className="text-2xl font-semibold">Where your software money goes</h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">As of {day(r.asOf)}, from your invoices, statements and seat exports.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Figure name="Spend a month" value={rupees(r.monthlySpend)} note={`${plural(r.tools.length, "tool")}, before tax`} />
        <Figure name="Possible saving a month" value={rupees(r.monthlySaving)} note="Overlaps and idle seats, nothing counted twice" />
        <Figure name="GST credit at risk" value={rupees(r.gstAtRisk)} note="Paid on invoices without your GSTIN" />
      </div>
      {r.queued || r.review || r.needsGstin || r.missingRates.length ? (
        <ul className="space-y-1 rounded-lg bg-amber-50 p-4 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          {r.queued ? <li>{plural(r.queued, "invoice")} being read.</li> : null}
          {r.review ? (
            <li>
              Not included yet: {plural(r.review, "invoice")} that could not be read completely.{" "}
              <Link href="/invoices?status=review" className={link}>
                Complete them
              </Link>
            </li>
          ) : null}
          {r.needsGstin ? (
            <li>
              GST was not checked.{" "}
              <Link href="/data" className={link}>
                Add your GSTIN
              </Link>
            </li>
          ) : null}
          {r.missingRates.length ? (
            <li>
              Bills in {r.missingRates.join(", ")} are in no total.{" "}
              <Link href="/data" className={link}>
                Add the exchange rate
              </Link>
            </li>
          ) : null}
        </ul>
      ) : null}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">What to look at</h2>
        {r.findings.length ? (
          <ul className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
            {r.findings.map((f, i) => (
              <li key={i} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 p-4">
                <div className="min-w-0 flex-1 basis-72 space-y-1">
                  <Badge tone={KIND[f.kind].tone}>{KIND[f.kind].label}</Badge>
                  <h3 className="font-medium break-words">{f.title}</h3>
                  <p className="text-sm text-zinc-700 dark:text-zinc-300">{f.detail}</p>
                  {f.invoiceIds.length ? (
                    <p className="text-xs text-zinc-600 dark:text-zinc-400">
                      Proof:{" "}
                      {f.invoiceIds.slice(0, 10).map((id, n) => (
                        <span key={id}>
                          {n ? ", " : ""}
                          <Link href={`/invoices/${id}`} className={link}>
                            invoice {id}
                          </Link>
                        </span>
                      ))}
                      {f.invoiceIds.length > 10 ? ` and ${f.invoiceIds.length - 10} more` : ""}
                    </p>
                  ) : null}
                </div>
                <p className="text-right">
                  <span className="font-semibold tabular-nums">{f.amount === null ? "No rate" : rupees(f.amount)}</span>
                  <span className="block text-xs text-zinc-600 dark:text-zinc-400">{KIND[f.kind].per}</span>
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Nothing found yet.{" "}
            <Link href="/invoices" className={link}>
              Upload your software invoices
            </Link>{" "}
            to start.
          </p>
        )}
      </section>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Your tools</h2>
        <Table
          head={["Tool", "Used for", "A month", "Seats", "Used"]}
          {...(r.tools.length ? {} : { empty: <Empty cols={5}>No bills yet.</Empty> })}
        >
          {r.tools.map((t) => (
            <tr key={t.key}>
              <Td className="font-medium break-words">{t.name}</Td>
              <Td>{t.category ?? "Unknown"}</Td>
              <Td className="whitespace-nowrap tabular-nums">
                {t.monthlyInr === null ? money(t.monthly, t.currency) : rupees(t.monthlyInr)}
                <span className="block text-xs text-zinc-600 dark:text-zinc-400">
                  {t.currency === "INR" || t.monthlyInr === null ? null : `${money(t.monthly, t.currency)} `}
                  {t.from === "card" ? "last card charge, with tax" : t.monthAssumed ? "no period on the bill, taken as a month" : null}
                </span>
              </Td>
              <Td className="tabular-nums">{t.seats ?? "?"}</Td>
              <Td className="tabular-nums">{t.active ?? "?"}</Td>
            </tr>
          ))}
        </Table>
      </section>
    </div>
  );
}
