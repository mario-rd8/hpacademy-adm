-- =============================================================================
-- HP Academy ADM — Migração: Agenda de Atendimentos de Vendas (Paulo Wendel)
-- Suporta LP pública (/agendar) com integração Calendário ADM + CRM + WhatsApp.
-- Script 100% idempotente e retrocompatível (BD-Perfect).
-- =============================================================================

-- 1. Configurações da Agenda de Atendimentos (singleton id = true)
CREATE TABLE IF NOT EXISTS adm.scheduling_settings (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id = true),
  active BOOLEAN NOT NULL DEFAULT true,
  teacher_id UUID REFERENCES adm.teachers(id) ON DELETE SET NULL,
  duration_minutes SMALLINT NOT NULL DEFAULT 45 CHECK (duration_minutes BETWEEN 15 AND 180),
  buffer_minutes SMALLINT NOT NULL DEFAULT 15 CHECK (buffer_minutes BETWEEN 0 AND 60),
  min_notice_hours SMALLINT NOT NULL DEFAULT 2 CHECK (min_notice_hours BETWEEN 0 AND 72),
  max_days_ahead SMALLINT NOT NULL DEFAULT 10 CHECK (max_days_ahead BETWEEN 1 AND 60),
  block_during_classes BOOLEAN NOT NULL DEFAULT false,
  notify_whatsapp TEXT NOT NULL DEFAULT '',
  location_address TEXT NOT NULL DEFAULT 'HP Academy — Recife/PE',
  maps_url TEXT NOT NULL DEFAULT '',
  weekly_schedule JSONB NOT NULL DEFAULT '{
    "1": { "enabled": true,  "start": "14:00", "end": "18:00" },
    "2": { "enabled": true,  "start": "14:00", "end": "18:00" },
    "3": { "enabled": true,  "start": "14:00", "end": "18:00" },
    "4": { "enabled": true,  "start": "14:00", "end": "18:00" },
    "5": { "enabled": true,  "start": "14:00", "end": "18:00" },
    "6": { "enabled": true,  "start": "09:00", "end": "12:00" },
    "0": { "enabled": false, "start": "09:00", "end": "12:00" }
  }'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO adm.scheduling_settings (id)
VALUES (true)
ON CONFLICT (id) DO NOTHING;

DROP TRIGGER IF EXISTS trg_adm_scheduling_settings_updated_at ON adm.scheduling_settings;
CREATE TRIGGER trg_adm_scheduling_settings_updated_at
  BEFORE UPDATE ON adm.scheduling_settings
  FOR EACH ROW EXECUTE FUNCTION adm.touch_updated_at();

GRANT ALL ON TABLE adm.scheduling_settings TO authenticated, service_role;

ALTER TABLE adm.scheduling_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "authenticated_all_scheduling_settings" ON adm.scheduling_settings;
CREATE POLICY "authenticated_all_scheduling_settings"
  ON adm.scheduling_settings FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- 2. Bloqueios pontuais de datas/horários (exceções do dia a dia)
CREATE TABLE IF NOT EXISTS adm.scheduling_blocks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  block_date DATE NOT NULL,
  all_day BOOLEAN NOT NULL DEFAULT true,
  start_time TIME,
  end_time TIME,
  reason TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_adm_scheduling_blocks_date
  ON adm.scheduling_blocks(block_date);

GRANT ALL ON TABLE adm.scheduling_blocks TO authenticated, service_role;

ALTER TABLE adm.scheduling_blocks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "authenticated_all_scheduling_blocks" ON adm.scheduling_blocks;
CREATE POLICY "authenticated_all_scheduling_blocks"
  ON adm.scheduling_blocks FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- 3. Campos extras no Calendário para armazenar dados do lead nas visitas de vendas
ALTER TABLE adm.calendar_events
  ADD COLUMN IF NOT EXISTS lead_id UUID,
  ADD COLUMN IF NOT EXISTS lead_name TEXT,
  ADD COLUMN IF NOT EXISTS lead_whatsapp TEXT,
  ADD COLUMN IF NOT EXISTS lead_interest TEXT;

NOTIFY pgrst, 'reload schema';
