"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState, type ReactNode } from "react";
import { type InvoiceDetail, type Settings, type ToolName } from "@/lib/api";
import { box, button, input } from "@/lib/styles";
import { correctInvoice, importSeats, importStatement, saveSettings, uploadInvoices, type FormState } from "./actions";

const initial: FormState = { error: null };
const Field = ({ name, children }: { name: string; children: ReactNode }) => (
  <label className="flex flex-col gap-1 text-sm">
    {name}
    {children}
  </label>
);
const Submit = ({ pending, state, children }: { pending: boolean; state: FormState; children: ReactNode }) => (
  <div className="flex flex-wrap items-center gap-3">
    <button disabled={pending} className={button}>
      {pending ? "Working…" : children}
    </button>
    <p role="status" className="min-w-0 text-sm break-words">
      {state.done ? <span className="text-emerald-700 dark:text-emerald-400">{state.done}. </span> : null}
      {state.error ? <span className="text-red-700 dark:text-red-400">{state.error}</span> : null}
    </p>
  </div>
);
// React resets a form once its action returns, so what was typed is kept here in case the action was refused.
const useText = (first: string | number | null | undefined) => {
  const [value, set] = useState(String(first ?? ""));
  return { value, onChange: (e: { target: { value: string } }) => set(e.target.value) };
};

/** Reloads the server-rendered page on an interval, so an invoice that has been read shows up by itself. */
export function AutoRefresh({ seconds }: { seconds: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), seconds * 1000);
    return () => clearInterval(t);
  }, [router, seconds]);
  return null;
}

export function UploadForm() {
  const [state, action, pending] = useActionState(uploadInvoices, initial);
  return (
    <form action={action} className={box}>
      <Field name="Invoices (PDF, up to 5 MB each and 20 MB together)">
        <input type="file" name="file" accept="application/pdf,.pdf" multiple required className={input} />
      </Field>
      <Submit pending={pending} state={state}>
        Upload
      </Submit>
    </form>
  );
}

const CSV = {
  statement: { run: importStatement, label: "Card or bank statement (CSV)", button: "Import statement" },
  seats: { run: importSeats, label: "Seat export (CSV)", button: "Import seats" },
};
export function CsvForm({ kind, children }: { kind: keyof typeof CSV; children: ReactNode }) {
  const [state, action, pending] = useActionState(CSV[kind].run, initial);
  return (
    <form action={action} className={box}>
      <Field name={CSV[kind].label}>
        <input type="file" name="file" accept="text/csv,.csv" required className={input} />
      </Field>
      <p className="text-sm text-zinc-600 dark:text-zinc-400">{children}</p>
      <Submit pending={pending} state={state}>
        {CSV[kind].button}
      </Submit>
    </form>
  );
}

export function SettingsForm({ settings }: { settings: Settings }) {
  const [state, action, pending] = useActionState(saveSettings, initial);
  const gstin = useText(settings.gstin);
  const usd = useText(settings.rates.USD);
  const eur = useText(settings.rates.EUR);
  const gbp = useText(settings.rates.GBP);
  return (
    <form action={action} className={box}>
      <Field name="Your GSTIN">
        <input name="gstin" maxLength={15} autoComplete="off" className={`${input} max-w-xs uppercase`} {...gstin} />
      </Field>
      <fieldset className="grid grid-cols-3 gap-3 sm:max-w-md">
        <legend className="mb-1 text-sm text-zinc-600 dark:text-zinc-400">Rupees your bank charges for one</legend>
        {(
          [
            ["USD", usd],
            ["EUR", eur],
            ["GBP", gbp],
          ] as const
        ).map(([name, text]) => (
          <Field key={name} name={name}>
            <input name={name} type="number" min="1" max="1000" step="0.01" className={`${input} w-full`} {...text} />
          </Field>
        ))}
      </fieldset>
      <Submit pending={pending} state={state}>
        Save
      </Submit>
    </form>
  );
}

const major = (minor: number | null) => (minor === null ? null : (minor / 100).toFixed(2));
export function InvoiceForm({ invoice, tools }: { invoice: InvoiceDetail; tools: ToolName[] }) {
  const [state, action, pending] = useActionState(correctInvoice, initial);
  const tool = useText(invoice.toolId);
  const vendor = useText(invoice.toolId ? null : invoice.vendor);
  const number = useText(invoice.number);
  const issuedOn = useText(invoice.issuedOn);
  const periodStart = useText(invoice.periodStart);
  const periodEnd = useText(invoice.periodEnd);
  const currency = useText(invoice.currency ?? "INR");
  const net = useText(major(invoice.net));
  const tax = useText(major(invoice.tax));
  const total = useText(major(invoice.total));
  const seats = useText(invoice.seats);
  const wide = `${input} w-full`;
  return (
    <form action={action} className={box}>
      <input type="hidden" name="id" value={invoice.id} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field name="Tool">
          <select name="toolId" className={wide} {...tool}>
            <option value="">Not in the list</option>
            {tools.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </Field>
        {tool.value ? (
          <span />
        ) : (
          <Field name="Vendor">
            <input name="vendor" required maxLength={120} className={wide} {...vendor} />
          </Field>
        )}
        <Field name="Invoice number">
          <input name="number" maxLength={60} className={wide} {...number} />
        </Field>
        <Field name="Invoice date">
          <input type="date" name="issuedOn" required className={wide} {...issuedOn} />
        </Field>
        <Field name="Period from">
          <input type="date" name="periodStart" className={wide} {...periodStart} />
        </Field>
        <Field name="Period to">
          <input type="date" name="periodEnd" className={wide} {...periodEnd} />
        </Field>
        <Field name="Currency">
          <select name="currency" className={wide} {...currency}>
            {["INR", "USD", "EUR", "GBP"].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field name="Seats">
          <input type="number" name="seats" min="1" max="100000" className={wide} {...seats} />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field name="Before tax">
          <input name="net" required inputMode="decimal" className={wide} {...net} />
        </Field>
        <Field name="Tax">
          <input name="tax" required inputMode="decimal" className={wide} {...tax} />
        </Field>
        <Field name="Total">
          <input name="total" required inputMode="decimal" className={wide} {...total} />
        </Field>
      </div>
      <Submit pending={pending} state={state}>
        Save invoice
      </Submit>
    </form>
  );
}
