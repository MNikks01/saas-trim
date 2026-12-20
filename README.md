# SaaS Trim

Upload your software invoices, a card statement and a seat export. You get a list of what to cut: seats nobody uses, tools that do the same job, and GST credit you lose because an invoice does not carry your GSTIN. Every finding links to the invoices it rests on. Made for small companies in India.

![saas-trim demo](docs/demo.gif)

**Not tax advice.** The GST checks follow [rule 46 of the CGST Rules](https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/rules/cgst_rules/active/chapter6/rule46_v1.00.html) (what an invoice must show) and [section 16(4) of the CGST Act](https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/acts/2017_CGST_act/active/chapter5/section16_v1.00.html) (until when credit can be taken), as read on 20 December 2026. Ask your accountant before you file.

## Features

- **Invoice reader:** takes the tool, number, dates, period, currency, tax, total and seats from a PDF. GSTINs are checked by their last character. An amount that does not add up, or a date like 03/04/2026 on a foreign invoice, is never guessed.
- **Claude for the rest:** asked only when the parser can't finish. It copies words from the invoice, and a value that is not printed there is thrown away.
- **Without `ANTHROPIC_API_KEY`:** everything works, and a person completes those invoices in a form next to the invoice's text.
- **Tool catalogue:** 63 tools in 22 groups, and what the office suites already include. It is a typed file in the code, so a change is reviewed and tested.
- **Report:**

| Finding            | What it means                                                                       | In the total                         |
| ------------------ | ----------------------------------------------------------------------------------- | ------------------------------------ |
| Overlap            | Two tools for one need, or a tool for something your suite includes                 | Monthly saving                       |
| Idle seats         | Seats not used for 30 days                                                          | Monthly saving, unless counted above |
| GST credit at risk | GST charged without your GSTIN on the invoice, in a year whose credit is still open | Its own total                        |
| Two bills          | Two invoices for the same days: a second account, or seats added                    | No                                   |
| Price              | The price of one seat went up by more than 5%                                       | No                                   |
| No invoice         | A card charge without an invoice near its date                                      | No                                   |
| Reverse charge     | Invoices from abroad, on which a registered business pays 18% IGST itself           | No                                   |

A bill in a foreign currency uses the rate you enter. Without one it is in no total, and the report says so.

| Endpoint                               | Auth    | Purpose                                                                            |
| -------------------------------------- | ------- | ---------------------------------------------------------------------------------- |
| `POST /v1/invoices`                    | API key | Upload `{fileName, pdf}` (base64, up to 5 MB) or `{fileName, text}`. Safe to retry |
| `GET /v1/invoices?status&limit&offset` | API key | Invoices, newest first                                                             |
| `GET /v1/invoices/:id`                 | API key | One invoice with its text and what is missing                                      |
| `PUT /v1/invoices/:id`                 | API key | Complete or correct it                                                             |
| `DELETE /v1/invoices/:id`              | API key | Delete it                                                                          |
| `POST /v1/statements`                  | API key | `{csv}` of a card or bank statement. Keeps only rows that name a known tool        |
| `POST /v1/seats`                       | API key | `{csv, asOf?}` with app, email and last active. Keeps only the counts              |
| `DELETE /v1/imports`                   | API key | Delete all imported charges and seats                                              |
| `GET`, `PUT /v1/settings`              | API key | Your GSTIN and exchange rates                                                      |
| `GET /v1/report`                       | API key | Totals, findings and tools                                                         |
| `GET /v1/tools`                        | API key | The catalogue                                                                      |
| `GET /healthz`, `/readyz`, `/metrics`  | no      | Liveness, readiness (Postgres; fails while draining), Prometheus                   |

Each API key is one company and sees only its own data. Another company's invoices return 404.

**Frontend:** built, because the report is the product. The Next.js app calls the API server-side with one API key, which never reaches the browser. It has no login of its own: deploy it behind SSO or a VPN.

## Run

```bash
cp .env.example .env                          # set POSTGRES_PASSWORD
docker compose up -d --build --wait           # postgres, api on :3000, worker, web on :3001
docker compose exec api node dist/keys.js web # prints an API key once: put it in .env as WEB_API_KEY
docker compose up -d --wait web
```

To try it with a made-up company, run `pnpm install && node apps/api/demo/files.ts sample`. Upload `sample/invoices/*.pdf`, then enter the GSTIN `27AAAAA0000A1Z2` and a dollar rate, and import the two CSV files under "Your data".

Development needs Node 24, pnpm 12 and Docker:

```bash
pnpm install && pnpm lint && pnpm typecheck && pnpm build
DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres pnpm test  # integration tests skip without it
scripts/smoke.sh http://localhost:3000 trim_...                              # against the stack, with a key made for it
cd apps/web && pnpm e2e                                                      # Playwright; deletes the web key's invoices first
```

## Tech

```
apps/api/   Express 5: TypeScript (ESM, strict), Postgres 17 via pg, zod, pino, prom-client, Sentry, Anthropic SDK, unpdf
  src/modules/invoices/     extract.ts (the parser), pdf.ts (PDF to text in its own thread), run.ts (one invoice, start to end)
  src/modules/report/       report.ts: every finding, as one function without a database
  src/modules/imports/      statements and seat exports
  src/modules/catalogue/, settings/, llm/, auth/, health/
  src/worker.ts             reads queued invoices
  demo/                     the sample company
apps/web/   Next.js 16 (App Router, React 19, Tailwind 4), server-rendered; writes via server actions
ops/prometheus/  scrape config, p95/p99 recording rules, alerts
scripts/    smoke.sh, backup.sh, restore.sh, backup-restore-test.sh
```

**Type safety:** TypeScript strict with `noUncheckedIndexedAccess`, and typescript-eslint's type-checked rules. Every SQL query has a typed row. zod validates env, requests, Claude's answers, and every API response the web app reads. Money is kept in whole paise or cents. Postgres itself refuses an invoice marked as read without a date, a currency or amounts.

**Operations:**

- **Queue:** Postgres rows claimed with `SKIP LOCKED` and a lease, so workers can be added and a dead worker's invoice is picked up again. A result is stored once. A file that keeps stopping the worker is given up after 3 tries.
- **Failures:** a PDF gets 15 s and 256 MB in its own thread. A Claude call times out after 60 s. A busy or unreachable model is tried again with backoff, up to 3 times, and then the invoice goes to a person. SQL statements stop after 10 s.
- **No double counting:** the same file is one invoice. So is the same number from the same vendor in another file. Statements that overlap add only new charges.
- **Database pool:** `DB_POOL_MAX` is 10 per process. Keep (API + worker replicas) × 10 below Postgres `max_connections` (100 by default, so up to 9 processes).
- **Shutdown:** SIGTERM fails readiness, drains requests, hands unfinished invoices back to the queue, then closes the pool under `SHUTDOWN_TIMEOUT_MS`. `docker compose stop` exits 0 for every service.
- **What to watch:** `ops/prometheus/alerts.yml` covers the API or worker down, 5xx rate, p99 latency, readiness, a stalled worker, invoices piling up, many invoices going to people (a vendor changed its layout), failing Claude calls, and values from Claude that the invoice does not print. `docker compose --profile monitoring up` starts Prometheus on :9090. Errors go to Sentry when `SENTRY_DSN` is set.
- **Rollback:** images are tagged with the git SHA, so a rollback redeploys the previous tag. Migrations only add (expand, then contract in a later release), so the previous image still runs.
- **Backups:** `backup.sh` and `restore.sh` use `pg_dump` and `pg_restore`. `backup-restore-test.sh` restores into a scratch database and compares row counts.

**Security:** API keys are random, stored as SHA-256 hashes and shown once. Rate limits apply per IP, and per key for uploads. A PDF is parsed in a thread without access to the environment, and deleted once its text is read. The text stays until you delete the invoice. From a statement only software charges are stored, and from a seat export only counts, never the people. Emails, phone numbers, GSTINs, PANs and card or account numbers are removed before a text goes to Claude. Names and addresses on the invoice are not. Invoice text is treated as data, never as instructions, and shown as text, never as HTML. CORS allows only `CORS_ORIGINS` (none by default). Credential headers are redacted from logs, and clients never see 5xx details. Containers run as non-root, read-only, with all capabilities dropped. `.trivyignore` lists two busybox findings that had no published fix, with an expiry date.

**Measured** (API and worker on the host, Postgres in Docker, MacBook, k6 for 45 s, no model): 100,000 invoices in the database, 2,000 of them and 1,000 card charges for the company under test. 20 people open the report and invoices while 5 new PDFs arrive per second. That is 2,814 requests at 61 req/s with 0 failures. p95 was 147 ms for the report, 114 ms for the list, 68 ms for one invoice and 121 ms for an upload. An uploaded PDF was read within 1.2 s at p95, part of it waiting for the next poll.

## Tradeoffs

- **Uploads, not connections:** Gmail and card feeds need OAuth apps and a review by each provider. Files work today, and the same endpoints could take their data.
- **Not tested on real invoices:** the parser was built on seven made-up PDFs. Real layouts will send more invoices to Claude or a person. **The planned trial with 10 small companies was not done.**
- **Not run live:** Claude was tested against a stand-in for its API, so prompts and quality are unproven.
- **No scans:** a PDF without text is refused with a reason. OCR is a later step.
- **The tool is the first known name in the text.** An unknown vendor that mentions Zoom higher up would be read as Zoom. The correction form fixes it.
- **An overlap is a question, not advice:** the report can't know why a team needs both tools, and findings can't be dismissed yet.
- **Only tools in the catalogue** are found in statements and seat exports. Unknown apps in a seat export are named after the import.
- **No pgvector and no Redis:** names are matched exactly, and one Postgres table is enough as a queue.
