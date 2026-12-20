import type pg from "pg";
import type { Settings } from "../report/report.js";

export class SettingsRepository {
  constructor(private readonly pool: pg.Pool) {}

  async get(apiKeyId: number): Promise<Settings> {
    const { rows } = await this.pool.query<Settings>("SELECT gstin, rates FROM settings WHERE api_key_id = $1", [apiKeyId]);
    return rows[0] ?? { gstin: null, rates: {} };
  }

  async save(apiKeyId: number, s: Settings): Promise<void> {
    await this.pool.query(
      `INSERT INTO settings (api_key_id, gstin, rates) VALUES ($1, $2, $3)
       ON CONFLICT (api_key_id) DO UPDATE SET gstin = excluded.gstin, rates = excluded.rates, updated_at = now()`,
      [apiKeyId, s.gstin, JSON.stringify(s.rates)],
    );
  }
}
