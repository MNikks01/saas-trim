import express, { Router, type RequestHandler } from "express";
import { z } from "zod";
import { isGstin } from "../invoices/gstin.js";
import type { SettingsRepository } from "./repository.js";

const Rate = z.number().min(1).max(1000);
const Body = z.object({
  gstin: z.string().trim().toUpperCase().refine(isGstin, "is not a valid GSTIN: check each character").nullable(),
  rates: z.strictObject({ USD: Rate.optional(), EUR: Rate.optional(), GBP: Rate.optional() }),
});

export function settingsRoutes({ repo, authenticate }: { repo: SettingsRepository; authenticate: RequestHandler }): Router {
  const router = Router();
  router.get("/v1/settings", authenticate, async (_req, res) => void res.json(await repo.get(res.locals.apiKeyId!)));
  router.put("/v1/settings", authenticate, express.json({ limit: "10kb" }), async (req, res) => {
    const settings = Body.parse(req.body);
    await repo.save(res.locals.apiKeyId!, settings);
    res.json(settings);
  });
  return router;
}
