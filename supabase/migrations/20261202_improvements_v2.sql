-- =============================================================================
-- Migration: Melhorias v2 — Regras do Agente IA + Contratos PDF (SSA e Professores)
-- =============================================================================

-- 1. Regras personalizadas do Agente IA + Contrato PDF único do SSA em adm.settings
ALTER TABLE adm.settings
  ADD COLUMN IF NOT EXISTS agent_rules TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS ssa_contract_path TEXT,
  ADD COLUMN IF NOT EXISTS ssa_contract_name TEXT;

-- 2. Contrato PDF individual de cada professor (ENEM / Particular) em adm.teachers
ALTER TABLE adm.teachers
  ADD COLUMN IF NOT EXISTS contract_path TEXT,
  ADD COLUMN IF NOT EXISTS contract_name TEXT;

NOTIFY pgrst, 'reload schema';
