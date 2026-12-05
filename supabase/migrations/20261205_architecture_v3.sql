-- =============================================================================
-- HP Academy ADM — Migração Arquitetural v3 (Metodologia BD-Perfect)
-- Conteúdo:
--   1. Cursos Dinâmicos (adm.program_courses) e remoção de CHECKs engessados
--   2. Rastreamento de Churn (adm.churn_reasons, adm.churn_events)
--   3. Calendário Expandido (Reposição, Reunião, Atendimento, Extra, Pacotes)
--   4. Cancelamentos de Aula (adm.class_cancellations)
--   5. Financeiro de Aulas Particulares (adm.private_lesson_charges)
--   6. Multi-Gateway de Pagamento (Asaas + PagBank) e preço padrão aula particular
--   7. Memória/Contexto do Agente IA (rolling_summary em adm.ai_conversations)
--   8. RLS e índices em todas as novas tabelas
--
-- Script 100% idempotente e retrocompatível com produção.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Cursos Dinâmicos (adm.program_courses)
-- Substitui a lista fixa de modalidades por cursos gerenciáveis em Configurações
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS adm.program_courses (
  code TEXT PRIMARY KEY,                           -- ex: 'ENEM', 'SSA_1', 'SSA_2', 'SSA_3', 'UP'
  name TEXT NOT NULL,                              -- ex: 'ENEM', 'SSA 1', 'Universidades Paulistas'
  short_name TEXT NOT NULL,                        -- ex: 'ENEM', 'SSA 1', 'UP'
  billing_group TEXT NOT NULL,                     -- agrupa regras de combo (ex: 'SSA', 'ENEM', 'UP')
  receiver_type TEXT NOT NULL DEFAULT 'teacher'
    CHECK (receiver_type IN ('hp', 'teacher')),    -- 'hp' = Caixa HP, 'teacher' = Pix do Professor
  consolidate_billing BOOLEAN NOT NULL DEFAULT false, -- true = 1 card/mês (SSA); false = 1 card/matéria
  has_combo_rules BOOLEAN NOT NULL DEFAULT true,   -- habilita aba de combo em Configurações
  color TEXT NOT NULL DEFAULT '#012d63',
  position INTEGER NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_adm_program_courses_updated_at ON adm.program_courses;
CREATE TRIGGER trg_adm_program_courses_updated_at
  BEFORE UPDATE ON adm.program_courses
  FOR EACH ROW EXECUTE FUNCTION adm.touch_updated_at();

-- Seed inicial idempotente (sem 'PARTICULAR', que agora é atendimento/agenda)
INSERT INTO adm.program_courses (
  code, name, short_name, billing_group, receiver_type, consolidate_billing, has_combo_rules, color, position
) VALUES
  ('ENEM',  'ENEM',  'ENEM',  'ENEM', 'teacher', false, true, '#eb5b29', 1),
  ('SSA_1', 'SSA 1', 'SSA 1', 'SSA',  'hp',      true,  true, '#012d63', 2),
  ('SSA_2', 'SSA 2', 'SSA 2', 'SSA',  'hp',      true,  true, '#0a4388', 3),
  ('SSA_3', 'SSA 3', 'SSA 3', 'SSA',  'hp',      true,  true, '#1459ad', 4)
ON CONFLICT (code) DO NOTHING;

-- Remove CHECK constraints engessadas de modality / modality_group / billing_scope
-- para suportar cursos dinâmicos (ex.: Universidades Paulistas)
DO $$
DECLARE
  rec RECORD;
BEGIN
  FOR rec IN
    SELECT con.conname, rel.relname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'adm'
      AND con.contype = 'c'
      AND (
        (rel.relname = 'courses'      AND pg_get_constraintdef(con.oid) ILIKE '%modality%') OR
        (rel.relname = 'enrollments'  AND pg_get_constraintdef(con.oid) ILIKE '%modality%') OR
        (rel.relname = 'combo_rules'  AND pg_get_constraintdef(con.oid) ILIKE '%modality_group%') OR
        (rel.relname = 'installments' AND pg_get_constraintdef(con.oid) ILIKE '%billing_scope%') OR
        (rel.relname = 'charge_logs'  AND pg_get_constraintdef(con.oid) ILIKE '%billing_scope%')
      )
  LOOP
    EXECUTE format('ALTER TABLE adm.%I DROP CONSTRAINT IF EXISTS %I', rec.relname, rec.conname);
  END LOOP;
END $$;

-- Recria índices parciais de installments aceitando qualquer escopo dinâmico
-- (mantém regra: SSA consolidado sem enrollment_id; demais escopos individuais com enrollment_id)
DROP INDEX IF EXISTS adm.uq_adm_installments_partner;
CREATE UNIQUE INDEX IF NOT EXISTS uq_adm_installments_partner
  ON adm.installments(student_id, academic_year, enrollment_id, kind, reference_month)
  WHERE billing_scope <> 'SSA' AND enrollment_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 2. Rastreamento de Churn (adm.churn_reasons & adm.churn_events)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS adm.churn_reasons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT UNIQUE NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO adm.churn_reasons (name, position) VALUES
  ('Financeiro / Orçamento', 1),
  ('Incompatibilidade de horário', 2),
  ('Mudança de cidade ou escola', 3),
  ('Aprovação / Concluiu objetivo', 4),
  ('Adaptação pedagógica', 5),
  ('Outro motivo', 6)
ON CONFLICT (name) DO NOTHING;

CREATE TABLE IF NOT EXISTS adm.churn_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES adm.students(id) ON DELETE CASCADE,
  enrollment_id UUID REFERENCES adm.enrollments(id) ON DELETE SET NULL, -- NULL = saída total do aluno
  event_type TEXT NOT NULL CHECK (event_type IN ('cancelled', 'paused', 'reactivated')),
  reason_id UUID REFERENCES adm.churn_reasons(id) ON DELETE SET NULL,
  reason_notes TEXT,
  effective_date DATE NOT NULL DEFAULT CURRENT_DATE,
  recorded_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_adm_churn_events_student
  ON adm.churn_events(student_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_adm_churn_events_date
  ON adm.churn_events(effective_date DESC, event_type);

ALTER TABLE adm.students
  ADD COLUMN IF NOT EXISTS deactivated_at DATE,
  ADD COLUMN IF NOT EXISTS last_churn_reason_id UUID REFERENCES adm.churn_reasons(id) ON DELETE SET NULL;

-- -----------------------------------------------------------------------------
-- 3. Calendário Expandido & Cancelamentos de Aula
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  rec RECORD;
BEGIN
  FOR rec IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'adm'
      AND rel.relname = 'calendar_events'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%event_type%'
  LOOP
    EXECUTE format('ALTER TABLE adm.calendar_events DROP CONSTRAINT IF EXISTS %I', rec.conname);
  END LOOP;
END $$;

ALTER TABLE adm.calendar_events
  ADD CONSTRAINT chk_adm_calendar_events_type
  CHECK (event_type IN ('particular', 'reposicao', 'reuniao', 'atendimento', 'extra', 'block'));

ALTER TABLE adm.calendar_events
  ADD COLUMN IF NOT EXISTS class_id UUID REFERENCES adm.classes(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS package_group_id UUID,
  ADD COLUMN IF NOT EXISTS package_index SMALLINT,
  ADD COLUMN IF NOT EXISTS package_total SMALLINT,
  ADD COLUMN IF NOT EXISTS unit_price NUMERIC(10, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS replaces_cancellation_id UUID;

CREATE INDEX IF NOT EXISTS idx_adm_calendar_events_package
  ON adm.calendar_events(package_group_id) WHERE package_group_id IS NOT NULL;

-- Registro estruturado de aulas canceladas (para relatórios futuros de perdas e reposição)
CREATE TABLE IF NOT EXISTS adm.class_cancellations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id UUID REFERENCES adm.classes(id) ON DELETE CASCADE,
  calendar_event_id UUID REFERENCES adm.calendar_events(id) ON DELETE CASCADE,
  cancelled_date DATE NOT NULL,
  start_time TIME,
  end_time TIME,
  teacher_id UUID REFERENCES adm.teachers(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  notified_students_count INTEGER NOT NULL DEFAULT 0,
  replacement_event_id UUID REFERENCES adm.calendar_events(id) ON DELETE SET NULL,
  recorded_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_adm_class_cancellations_date
  ON adm.class_cancellations(cancelled_date DESC);

-- -----------------------------------------------------------------------------
-- 4. Financeiro de Aulas Particulares (X cards individuais por pacote)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS adm.private_lesson_charges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES adm.students(id) ON DELETE CASCADE,
  teacher_id UUID REFERENCES adm.teachers(id) ON DELETE SET NULL,
  calendar_event_id UUID REFERENCES adm.calendar_events(id) ON DELETE SET NULL,
  package_group_id UUID,
  lesson_index SMALLINT NOT NULL DEFAULT 1,
  lesson_total SMALLINT NOT NULL DEFAULT 1,
  lesson_date DATE NOT NULL,
  amount NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'paid', 'waived', 'cancelled')),
  paid_at TIMESTAMPTZ,
  paid_amount NUMERIC(10, 2),
  payment_method TEXT CHECK (payment_method IS NULL OR payment_method IN ('pix', 'boleto', 'cash', 'card', 'transfer')),
  receipt_url TEXT,
  paid_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_adm_private_lesson_charges_student
  ON adm.private_lesson_charges(student_id, lesson_date ASC);
CREATE INDEX IF NOT EXISTS idx_adm_private_lesson_charges_event
  ON adm.private_lesson_charges(calendar_event_id) WHERE calendar_event_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_adm_private_lesson_charges_updated_at ON adm.private_lesson_charges;
CREATE TRIGGER trg_adm_private_lesson_charges_updated_at
  BEFORE UPDATE ON adm.private_lesson_charges
  FOR EACH ROW EXECUTE FUNCTION adm.touch_updated_at();

-- -----------------------------------------------------------------------------
-- 5. Multi-Gateway de Pagamento (Asaas + PagBank) e Configurações Extras
-- -----------------------------------------------------------------------------
ALTER TABLE adm.settings
  ADD COLUMN IF NOT EXISTS payment_gateway_default TEXT NOT NULL DEFAULT 'asaas'
    CHECK (payment_gateway_default IN ('asaas', 'pagbank')),
  ADD COLUMN IF NOT EXISTS pagbank_environment TEXT NOT NULL DEFAULT 'sandbox'
    CHECK (pagbank_environment IN ('sandbox', 'production')),
  ADD COLUMN IF NOT EXISTS default_private_lesson_price NUMERIC(10, 2) NOT NULL DEFAULT 150.00;

ALTER TABLE adm.installments
  ADD COLUMN IF NOT EXISTS gateway_provider TEXT
    CHECK (gateway_provider IS NULL OR gateway_provider IN ('asaas', 'pagbank')),
  ADD COLUMN IF NOT EXISTS gateway_payment_id TEXT,
  ADD COLUMN IF NOT EXISTS gateway_invoice_url TEXT;

CREATE INDEX IF NOT EXISTS idx_adm_installments_gateway
  ON adm.installments(gateway_provider, gateway_payment_id)
  WHERE gateway_payment_id IS NOT NULL;

-- Atualiza constraint paid_via para suportar pagbank_webhook
DO $$
DECLARE
  rec RECORD;
BEGIN
  FOR rec IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'adm'
      AND rel.relname = 'installments'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%paid_via%'
  LOOP
    EXECUTE format('ALTER TABLE adm.installments DROP CONSTRAINT IF EXISTS %I', rec.conname);
  END LOOP;
END $$;

ALTER TABLE adm.installments
  ADD CONSTRAINT chk_adm_installments_paid_via
  CHECK (paid_via IS NULL OR paid_via IN ('manual', 'ai_assisted', 'asaas_webhook', 'pagbank_webhook'));

ALTER TABLE adm.charge_logs
  ADD COLUMN IF NOT EXISTS gateway_provider TEXT,
  ADD COLUMN IF NOT EXISTS gateway_payment_id TEXT,
  ADD COLUMN IF NOT EXISTS gateway_invoice_url TEXT;

-- -----------------------------------------------------------------------------
-- 6. Memória/Contexto Persistente do Agente IA
-- -----------------------------------------------------------------------------
ALTER TABLE adm.ai_conversations
  ADD COLUMN IF NOT EXISTS rolling_summary TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS summary_upto_message_id UUID,
  ADD COLUMN IF NOT EXISTS last_message_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_adm_ai_conversations_user_recent
  ON adm.ai_conversations(user_id, source, last_message_at DESC);

-- -----------------------------------------------------------------------------
-- 7. Permissões e RLS nas Novas Tabelas (BD-Perfect)
-- -----------------------------------------------------------------------------
GRANT ALL ON ALL TABLES IN SCHEMA adm TO authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA adm TO authenticated, service_role;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'program_courses',
    'churn_reasons',
    'churn_events',
    'class_cancellations',
    'private_lesson_charges'
  ] LOOP
    EXECUTE format('ALTER TABLE adm.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS "authenticated_all_%s" ON adm.%I', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY "authenticated_all_%s" ON adm.%I FOR ALL TO authenticated USING (true) WITH CHECK (true)',
      tbl, tbl
    );
  END LOOP;
END $$;
