-- =============================================================================
-- HP Academy ADM — Migração: Ano Letivo Padrão + Defaults Financeiros (Dia 5 / Acréscimo R$ 0)
-- Script 100% idempotente e retrocompatível (BD-Perfect).
-- =============================================================================

ALTER TABLE adm.settings
  ADD COLUMN IF NOT EXISTS default_academic_year SMALLINT NOT NULL DEFAULT 2027;

ALTER TABLE adm.settings
  ALTER COLUMN default_late_fee SET DEFAULT 0.00;

UPDATE adm.settings
SET default_late_fee = 0.00
WHERE id = true AND default_late_fee = 100.00;

ALTER TABLE adm.students
  ALTER COLUMN due_day SET DEFAULT 5,
  ALTER COLUMN late_fee_amount SET DEFAULT 0.00;

NOTIFY pgrst, 'reload schema';
