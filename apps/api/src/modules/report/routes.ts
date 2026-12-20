import { Router, type RequestHandler } from "express";
import { addDays, todayInIndia } from "../../lib/dates.js";
import type { ImportRepository } from "../imports/repository.js";
import type { InvoiceRepository } from "../invoices/repository.js";
import type { SettingsRepository } from "../settings/repository.js";
import { buildReport } from "./report.js";

/** Two years: an annual bill, the one before it for the price, and some slack. */
const LOOK_BACK_DAYS = 760;

export function reportRoutes(deps: {
  invoices: InvoiceRepository;
  imports: ImportRepository;
  settings: SettingsRepository;
  authenticate: RequestHandler;
}): Router {
  const router = Router();
  router.get("/v1/report", deps.authenticate, async (_req, res) => {
    const id = res.locals.apiKeyId!;
    const today = todayInIndia();
    const since = addDays(today, -LOOK_BACK_DAYS);
    const [invoices, unfinished, charges, seats, settings] = await Promise.all([
      deps.invoices.forReport(id, since),
      deps.invoices.unfinished(id),
      deps.imports.charges(id, since),
      deps.imports.seats(id),
      deps.settings.get(id),
    ]);
    res.json({ ...buildReport({ invoices, charges, seats, settings, today }), ...unfinished });
  });
  return router;
}
