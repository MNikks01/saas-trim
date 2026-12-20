-- Load-test data: 100,000 invoices of 50 companies. The company under test has 2,000 (two years of 83 bills a month),
-- 1,000 card charges and seats for 20 tools.
-- psql "$DATABASE_URL" -v key_id=<api_keys.id> -f apps/api/load/seed.sql
INSERT INTO api_keys (name, key_hash) SELECT 'load ' || g, lpad(g::text, 64, '0') FROM generate_series(1, 49) g;
INSERT INTO settings (api_key_id, gstin, rates) VALUES (:key_id, '27AAAAA0000A1Z2', '{"USD": 90}')
  ON CONFLICT (api_key_id) DO UPDATE SET gstin = excluded.gstin, rates = excluded.rates;
CREATE TEMP TABLE t AS SELECT tool, n FROM unnest(ARRAY['slack','zoom','notion','figma','asana','clickup','hubspot','zendesk','github','datadog',
  'google-workspace','miro','canva','calendly','keka','zapier','grammarly','sentry','docusign','dropbox']) WITH ORDINALITY AS x(tool, n);
INSERT INTO invoices (api_key_id, file_name, file_hash, text, status, read_by, tool_id, vendor, number, issued_on, period_start, period_end,
                      currency, net, tax, total, seats, gstins)
SELECT k.id, 'load.pdf', md5(k.id || '-' || g) || md5(g || '-' || k.id), repeat('An invoice line of ordinary length. ', 40), 'ready', 'parser',
       t.tool, initcap(t.tool), 'L-' || g, d, d, d + 29, CASE WHEN g % 3 = 0 THEN 'USD' ELSE 'INR' END, 100000, 18000, 118000, 10 + g % 5,
       CASE WHEN g % 4 = 0 THEN ARRAY['27AAAAA0000A1Z2'] ELSE '{}'::text[] END
FROM api_keys k, generate_series(1, 2000) g JOIN t ON t.n = 1 + g % 20, LATERAL (SELECT current_date - (g * 730 / 2000) AS d) dates
WHERE k.id = :key_id OR k.name LIKE 'load %';
INSERT INTO charges SELECT :key_id, t.tool, current_date - g % 700, 'INR', 1000 + g, 1 FROM generate_series(1, 1000) g JOIN t ON t.n = 1 + g % 20;
INSERT INTO seats SELECT :key_id, tool, 12, 8, current_date FROM t;
ANALYZE;
