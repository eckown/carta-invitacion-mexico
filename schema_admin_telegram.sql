-- Tablas nuevas para CMS, layout dinámico, tracking sin PII y auditoría de Telegram
CREATE TABLE IF NOT EXISTS cms_overrides (
  lang TEXT NOT NULL CHECK (lang IN ('es', 'en')),
  cms_key TEXT NOT NULL,
  value_text TEXT NOT NULL,
  is_html INTEGER NOT NULL DEFAULT 0 CHECK (is_html IN (0, 1)),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (lang, cms_key)
);

CREATE TABLE IF NOT EXISTS layout_config (
  section_id TEXT PRIMARY KEY,
  sort_order INTEGER NOT NULL DEFAULT 100,
  sort_order_mobile INTEGER NOT NULL DEFAULT 100,
  is_visible INTEGER NOT NULL DEFAULT 1 CHECK (is_visible IN (0, 1)),
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS analytics_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_name TEXT NOT NULL,
  block_id TEXT,
  lang TEXT NOT NULL DEFAULT 'es' CHECK (lang IN ('es', 'en')),
  meta_json TEXT,
  is_test INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS telegram_alerts_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  alert_type TEXT NOT NULL,
  ref_folio TEXT,
  status TEXT NOT NULL CHECK (status IN ('sent', 'skipped', 'error')),
  error_msg TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_analytics_created_at ON analytics_events(created_at);
CREATE INDEX IF NOT EXISTS idx_analytics_event_name ON analytics_events(event_name);
CREATE INDEX IF NOT EXISTS idx_tg_log_created_at ON telegram_alerts_log(created_at);

-- Valores iniciales de bloques (coinciden con los data-section-id de index.html)
INSERT OR IGNORE INTO layout_config (section_id, sort_order, sort_order_mobile, is_visible, updated_at) VALUES
  ('notice',       10, 10, 1, 0),
  ('folio-banner', 20, 20, 1, 0),
  ('benefits',     30, 30, 1, 0),
  ('plans',        40, 40, 1, 0),
  ('workspace',    50, 50, 1, 0),
  ('faq',          60, 60, 1, 0);

-- Claves nuevas en app_config (no sobrescribe las existentes)
INSERT OR IGNORE INTO app_config (key, value) VALUES
  ('price_5_usd', '5'),
  ('price_15_usd', '15'),
  ('stage_mode', '0'),
  ('usd_mxn_rate', '20.0'),
  ('iva_rate', '0.16'),
  ('resico_rate', '0.01'),
  ('max_edits', '5'),
  ('workspace_layout', 'form-left'),
  ('consent_mode', 'off'),
  ('analytics_head_snippet', ''),
  ('analytics_body_start_snippet', ''),
  ('analytics_body_end_snippet', ''),
  ('telegram_enabled', '1'),
  ('telegram_notify_paid', '1'),
  ('telegram_notify_error', '1'),
  ('telegram_notify_free', '0'),
  ('telegram_notify_delete', '0'),
  ('telegram_last_daily_summary', '');