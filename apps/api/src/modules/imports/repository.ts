import type pg from "pg";
import { transaction } from "../../lib/tx.js";
import type { Charge, Seats } from "./csv.js";

export class ImportRepository {
  constructor(private readonly pool: pg.Pool) {}

  /** Adds charges that are not there yet, so uploading a statement again, or one that overlaps, counts nothing twice. */
  async addCharges(apiKeyId: number, charges: Charge[]): Promise<number> {
    const seen = new Map<string, number>();
    const nth = charges.map((c) => {
      const key = JSON.stringify([c.toolId, c.chargedOn, c.currency, c.amount]);
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      return n;
    });
    const { rowCount } = await this.pool.query(
      `INSERT INTO charges (api_key_id, tool_id, charged_on, currency, amount, nth)
       SELECT $1, * FROM unnest($2::text[], $3::date[], $4::text[], $5::bigint[], $6::int[]) ON CONFLICT DO NOTHING`,
      [
        apiKeyId,
        charges.map((c) => c.toolId),
        charges.map((c) => c.chargedOn),
        charges.map((c) => c.currency),
        charges.map((c) => c.amount),
        nth,
      ],
    );
    return rowCount ?? 0;
  }

  /** A new export replaces the last one for the tools it names. */
  async saveSeats(apiKeyId: number, seats: Seats[], asOf: string): Promise<void> {
    await transaction(this.pool, async (db) => {
      for (const s of seats)
        await db.query(
          `INSERT INTO seats (api_key_id, tool_id, assigned, active, as_of) VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (api_key_id, tool_id) DO UPDATE SET assigned = excluded.assigned, active = excluded.active, as_of = excluded.as_of`,
          [apiKeyId, s.toolId, s.assigned, s.active, asOf],
        );
    });
  }

  async charges(apiKeyId: number, since: string): Promise<Charge[]> {
    const { rows } = await this.pool.query<Omit<Charge, "amount"> & { amount: string }>(
      `SELECT tool_id AS "toolId", charged_on::text AS "chargedOn", currency, amount FROM charges WHERE api_key_id = $1 AND charged_on >= $2`,
      [apiKeyId, since],
    );
    return rows.map((r) => ({ ...r, amount: Number(r.amount) }));
  }

  async seats(apiKeyId: number): Promise<(Seats & { asOf: string })[]> {
    const { rows } = await this.pool.query<Seats & { asOf: string }>(
      `SELECT tool_id AS "toolId", assigned, active, as_of::text AS "asOf" FROM seats WHERE api_key_id = $1`,
      [apiKeyId],
    );
    return rows;
  }

  async clear(apiKeyId: number): Promise<void> {
    await transaction(this.pool, async (db) => {
      await db.query("DELETE FROM charges WHERE api_key_id = $1", [apiKeyId]);
      await db.query("DELETE FROM seats WHERE api_key_id = $1", [apiKeyId]);
    });
  }
}
