-- =============================================================================
-- HP Academy ADM — Migração: Acréscimo após vencimento (pontualidade)
-- Script 100% idempotente e retrocompatível.
-- =============================================================================

ALTER TABLE adm.settings
  ADD COLUMN IF NOT EXISTS default_late_fee NUMERIC(10, 2) NOT NULL DEFAULT 100.00;

ALTER TABLE adm.students
  ADD COLUMN IF NOT EXISTS late_fee_amount NUMERIC(10, 2) NOT NULL DEFAULT 100.00;
