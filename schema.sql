CREATE TABLE IF NOT EXISTS folios_ledger (
  folio TEXT PRIMARY KEY,
  plan TEXT NOT NULL CHECK (plan IN ('free', '5', '15')),
  amount_usd INTEGER NOT NULL DEFAULT 0,
  provider TEXT NOT NULL DEFAULT 'none' CHECK (provider IN ('none', 'stripe', 'paypal')),
  payment_status TEXT NOT NULL DEFAULT 'draft' CHECK (payment_status IN ('draft', 'paid', 'deleted')),
  lang TEXT NOT NULL DEFAULT 'es' CHECK (lang IN ('es', 'en')),
  airport_iata TEXT,
  created_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE TABLE IF NOT EXISTS drafts_temp (
  folio TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  host_email TEXT NOT NULL,
  guest_email TEXT,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (folio) REFERENCES folios_ledger(folio)
);

CREATE INDEX IF NOT EXISTS idx_drafts_expires_at ON drafts_temp(expires_at);
CREATE INDEX IF NOT EXISTS idx_ledger_created_at ON folios_ledger(created_at);