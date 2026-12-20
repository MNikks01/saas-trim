import type pg from "pg";
import type { Config } from "./config.js";
import { bearerAuth, createBaseApp, finish, perMinute } from "./lib/http.js";
import { createMetrics, type Metrics } from "./lib/metrics.js";
import { ApiKeyRepository } from "./modules/auth/repository.js";
import { healthRoutes } from "./modules/health/routes.js";
import { ImportRepository } from "./modules/imports/repository.js";
import { importRoutes } from "./modules/imports/routes.js";
import { InvoiceRepository } from "./modules/invoices/repository.js";
import { invoiceRoutes } from "./modules/invoices/routes.js";
import { reportRoutes } from "./modules/report/routes.js";
import { SettingsRepository } from "./modules/settings/repository.js";
import { settingsRoutes } from "./modules/settings/routes.js";

export interface AppDeps {
  config: Config;
  pool: pg.Pool;
  metrics?: Metrics;
  /** True once shutdown has begun, so readiness fails while in-flight requests drain. */
  isShuttingDown?: () => boolean;
}

/** Composition root: wires modules together. HTTP lives in routes, logic in the domain files, SQL in repositories. */
export function buildApp({ config, pool, metrics = createMetrics(), isShuttingDown = () => false }: AppDeps) {
  const app = createBaseApp({
    logLevel: config.LOG_LEVEL,
    trustProxy: config.TRUST_PROXY,
    corsOrigins: config.CORS_ORIGINS,
    httpDuration: metrics.httpDuration,
  });
  const keys = new ApiKeyRepository(pool);
  const authenticate = bearerAuth((k) => keys.findActiveId(k));
  const limit = perMinute(config.UPLOAD_RATE_LIMIT_PER_MINUTE, (_req, res) => `key:${res.locals.apiKeyId}`);
  const invoices = new InvoiceRepository(pool);
  const imports = new ImportRepository(pool);
  const settings = new SettingsRepository(pool);

  app.use(healthRoutes({ metrics, isShuttingDown, ping: () => pool.query("SELECT 1") }));
  app.use(perMinute(config.RATE_LIMIT_PER_MINUTE));
  // Uploads bring their own, larger parser.
  app.use(invoiceRoutes({ repo: invoices, authenticate, limit }));
  app.use(importRoutes({ repo: imports, authenticate, limit }));
  app.use(settingsRoutes({ repo: settings, authenticate }));
  app.use(reportRoutes({ invoices, imports, settings, authenticate }));
  return finish(app);
}
