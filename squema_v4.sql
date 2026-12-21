-- 1. Configuración dinámica (precios, stage y parámetros fiscales editables desde /admin)
CREATE TABLE IF NOT EXISTS app_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

INSERT OR IGNORE INTO app_config (key, value, updated_at) VALUES
  ('price_5_usd', '5', strftime('%s','now') * 1000),
  ('price_15_usd', '15', strftime('%s','now') * 1000),
  ('stage_mode', '0', strftime('%s','now') * 1000),
  ('usd_mxn_rate', '20.00', strftime('%s','now') * 1000),
  ('iva_rate', '0.16', strftime('%s','now') * 1000),
  ('resico_rate', '0.01', strftime('%s','now') * 1000),
  ('max_edits', '5', strftime('%s','now') * 1000),
  ('ai_max_redrafts', '2', strftime('%s','now') * 1000);

-- 2. Ampliar folios_ledger para pagos Stripe, Identity Lock, uso de IA y aislamiento de pruebas
ALTER TABLE folios_ledger ADD COLUMN provider_tx_id TEXT;
ALTER TABLE folios_ledger ADD COLUMN paid_at INTEGER;
ALTER TABLE folios_ledger ADD COLUMN ai_uses INTEGER NOT NULL DEFAULT 0;
ALTER TABLE folios_ledger ADD COLUMN edit_uses INTEGER NOT NULL DEFAULT 0;
ALTER TABLE folios_ledger ADD COLUMN currency_rate_mxn REAL;
ALTER TABLE folios_ledger ADD COLUMN is_test INTEGER NOT NULL DEFAULT 0;
ALTER TABLE folios_ledger ADD COLUMN identity_lock_name TEXT;
ALTER TABLE folios_ledger ADD COLUMN identity_lock_pass TEXT;

-- 3. Bitácora técnica (webhooks, errores de correo, ejecuciones de Anthropic y simulaciones stage)
CREATE TABLE IF NOT EXISTS event_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  folio TEXT,
  event_type TEXT NOT NULL,
  level TEXT NOT NULL DEFAULT 'info',
  message TEXT NOT NULL,
  is_test INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_event_logs_created ON event_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_folios_is_test ON folios_ledger(is_test, created_at DESC);
