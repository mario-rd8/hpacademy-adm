-- =============================================================================
-- HP Academy ADM — Migração: Ano Letivo Padrão para Novas Matrículas
-- Script 100% idempotente e retrocompatível (BD-Perfect).
-- =============================================================================

ALTER TABLE adm.settings
  ADD COLUMN IF NOT EXISTS default_academic_year SMALLINT NOT NULL DEFAULT 2027;

NOTIFY pgrst, 'reload schema';
