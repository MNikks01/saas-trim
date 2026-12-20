import express, { Router, type RequestHandler } from "express";
import { z } from "zod";
import { daysBetween, todayInIndia } from "../../lib/dates.js";
import { ACTIVE_DAYS, CsvError, readSeats, readStatement } from "./csv.js";
import type { ImportRepository } from "./repository.js";

const Csv = z.object({ csv: z.string().min(1).max(4_000_000) });
const SeatsBody = Csv.extend({ asOf: z.iso.date().optional() });

/** A file that can't be read is the sender's to fix, so its reason goes back as a 400. */
const read = <T>(fn: () => T): T => {
  try {
    return fn();
  } catch (err) {
    if (err instanceof CsvError) throw Object.assign(err, { status: 400, expose: true });
    throw err;
  }
};

export function importRoutes(deps: { repo: ImportRepository; authenticate: RequestHandler; limit: RequestHandler }): Router {
  const { repo, authenticate, limit } = deps;
  const router = Router();
  const before = [authenticate, limit, express.json({ limit: "5mb" })];

  router.post("/v1/statements", ...before, async (req, res) => {
    const { csv } = Csv.parse(req.body);
    const { charges, rows, unreadable } = read(() => readStatement(csv));
    const added = await repo.addCharges(res.locals.apiKeyId!, charges);
    res.json({ rows, software: charges.length, added, unreadable });
  });

  router.post("/v1/seats", ...before, async (req, res) => {
    const { csv, asOf = todayInIndia() } = SeatsBody.parse(req.body);
    const { seats, unknownTools } = read(() => readSeats(csv, (last) => daysBetween(last, asOf) <= ACTIVE_DAYS));
    await repo.saveSeats(res.locals.apiKeyId!, seats, asOf);
    res.json({ seats, unknownTools, asOf });
  });

  router.delete("/v1/imports", authenticate, async (_req, res) => {
    await repo.clear(res.locals.apiKeyId!);
    res.status(204).end();
  });
  return router;
}
