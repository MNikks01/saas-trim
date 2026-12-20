CREATE TABLE api_keys (
  id          bigserial PRIMARY KEY,
  name        text NOT NULL,
  key_hash    char(64) NOT NULL UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  revoked_at  timestamptz
);

-- One row per company. rates: rupees for one unit of a foreign currency.
CREATE TABLE settings (
  api_key_id  bigint PRIMARY KEY REFERENCES api_keys(id),
  gstin       char(15),
  rates       jsonb NOT NULL DEFAULT '{}',
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Money is in hundredths of the currency. The PDF is dropped once its text has been read.
CREATE TABLE invoices (
  id            bigserial PRIMARY KEY,
  api_key_id    bigint NOT NULL REFERENCES api_keys(id),
  file_name     text NOT NULL,
  file_hash     char(64) NOT NULL,
  pdf           bytea,
  text          text,
  status        text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'ready', 'review', 'failed')),
  -- What a person has to look at, or why the file could not be used.
  problems      text[] NOT NULL DEFAULT '{}',
  read_by       text CHECK (read_by IN ('parser', 'claude', 'person')),
  attempts      int NOT NULL DEFAULT 0,
  run_after     timestamptz NOT NULL DEFAULT now(),
  created_at    timestamptz NOT NULL DEFAULT now(),
  tool_id       text,
  vendor        text,
  number        text,
  issued_on     date,
  period_start  date,
  period_end    date,
  currency      text CHECK (currency IN ('INR', 'USD', 'EUR', 'GBP')),
  net           bigint CHECK (net >= 0),
  tax           bigint CHECK (tax >= 0),
  total         bigint CHECK (total >= 0),
  seats         int CHECK (seats > 0),
  gstins        text[] NOT NULL DEFAULT '{}',
  -- The same file twice is one invoice, so an upload can be retried.
  UNIQUE (api_key_id, file_hash),
  CHECK (period_end > period_start),
  -- The report only ever sees complete invoices.
  CHECK (status <> 'ready' OR (vendor IS NOT NULL AND issued_on IS NOT NULL AND currency IS NOT NULL
    AND net IS NOT NULL AND tax IS NOT NULL AND total IS NOT NULL))
);
-- The same invoice in two files (a copy from the mail, another from the billing page) must not be counted twice.
CREATE UNIQUE INDEX invoices_number_idx ON invoices (api_key_id, lower(vendor), number) WHERE status = 'ready' AND number IS NOT NULL;
CREATE INDEX invoices_due_idx ON invoices (run_after) WHERE status = 'queued';
CREATE INDEX invoices_company_idx ON invoices (api_key_id, id DESC);
CREATE INDEX invoices_report_idx ON invoices (api_key_id, issued_on) WHERE status = 'ready';

-- Card and bank rows that name a known tool. nth tells two equal charges on one day apart.
CREATE TABLE charges (
  api_key_id  bigint NOT NULL REFERENCES api_keys(id),
  tool_id     text NOT NULL,
  charged_on  date NOT NULL,
  currency    text NOT NULL CHECK (currency IN ('INR', 'USD', 'EUR', 'GBP')),
  amount      bigint NOT NULL CHECK (amount > 0),
  nth         int NOT NULL,
  PRIMARY KEY (api_key_id, tool_id, charged_on, currency, amount, nth)
);
CREATE INDEX charges_date_idx ON charges (api_key_id, charged_on);

-- Counts only: who the people are is never stored.
CREATE TABLE seats (
  api_key_id  bigint NOT NULL REFERENCES api_keys(id),
  tool_id     text NOT NULL,
  assigned    int NOT NULL CHECK (assigned > 0),
  active      int NOT NULL CHECK (active >= 0 AND active <= assigned),
  as_of       date NOT NULL,
  PRIMARY KEY (api_key_id, tool_id)
);
