import type { Metadata } from "next";
import { apiGet, configured, SettingsSchema } from "@/lib/api";
import { quiet } from "@/lib/styles";
import { clearImports } from "../actions";
import { CsvForm, SettingsForm } from "../forms";
import { NeedsKey } from "../ui";

export const metadata: Metadata = { title: "Your data" };

export default async function Data() {
  if (!configured()) return <NeedsKey />;
  const settings = (await apiGet("/v1/settings", SettingsSchema)) ?? { gstin: null, rates: {} };
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Your data</h1>
      <SettingsForm settings={settings} />
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <CsvForm kind="statement">
          Needs a date, a description and an amount column. Only rows that name a known software tool are kept: salaries, rent and the rest
          are never stored.
        </CsvForm>
        <CsvForm kind="seats">
          Needs the columns app, email and last active, from each tool&apos;s admin page. A seat not used for 30 days is idle. Only the
          counts are kept, not the people.
        </CsvForm>
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer">Delete the imported charges and seats</summary>
        <form action={clearImports} className="pt-2">
          <button className={quiet}>Delete for good</button>
        </form>
      </details>
    </div>
  );
}
