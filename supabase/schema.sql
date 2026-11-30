-- =============================================================================
-- HP Academy ADM — Schema Declarativo Completo (Metodologia BD-Perfect)
-- Schema alvo: adm (no mesmo Supabase do CRM: https://supabase.evaflow.com.br)
--
-- PRÉ-REQUISITO NO COOLIFY / SUPABASE (PostgREST):
-- Atualize a variável PGRST_DB_SCHEMAS para incluir `adm` e reinicie o serviço:
--   PGRST_DB_SCHEMAS=public,storage,graphql_public,crm,adm
--
-- GARANTIA DE COMPATIBILIDADE:
-- Este script NÃO altera nem remove nada destrutivo no schema `crm`.
-- Apenas adiciona colunas opcionais (`email`, `avatar_url`) em `crm.profiles`.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. Ajuste aditivo e retrocompatível no schema `crm` (Perfil do Usuário)
-- -----------------------------------------------------------------------------
ALTER TABLE crm.profiles
  ADD COLUMN IF NOT EXISTS email TEXT,
  ADD COLUMN IF NOT EXISTS avatar_url TEXT;

-- -----------------------------------------------------------------------------
-- 1. Criação do Schema `adm` e Permissões
-- -----------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS adm;

GRANT USAGE ON SCHEMA adm TO anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA adm TO authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA adm TO authenticated, service_role;
GRANT ALL ON ALL FUNCTIONS IN SCHEMA adm TO authenticated, service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA adm
  GRANT ALL ON TABLES TO authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA adm
  GRANT ALL ON SEQUENCES TO authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA adm
  GRANT ALL ON FUNCTIONS TO authenticated, service_role;

-- Função utilitária de updated_at
CREATE OR REPLACE FUNCTION adm.touch_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- -----------------------------------------------------------------------------
-- 2. Escolas de Origem (adm.schools)
-- Autocomplete na matrícula + criação rápida + Ranking de Origem no Dashboard
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS adm.schools (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  normalized_name TEXT GENERATED ALWAYS AS (lower(trim(name))) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_adm_schools_normalized_name
  ON adm.schools(normalized_name);

-- -----------------------------------------------------------------------------
-- 3. Matérias / Disciplinas (adm.subjects)
-- Dinâmico: começa com QUI, MAT, FIS, BIO, LIN e aceita novas (Inglês, Humanas...)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS adm.subjects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT UNIQUE NOT NULL,          -- ex: QUI, MAT, FIS, BIO, LIN
  name TEXT NOT NULL,                 -- ex: Química, Matemática, Linguagens
  color TEXT NOT NULL DEFAULT '#eb5b29',
  position INTEGER NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_adm_subjects_updated_at
  BEFORE UPDATE ON adm.subjects
  FOR EACH ROW EXECUTE FUNCTION adm.touch_updated_at();

-- -----------------------------------------------------------------------------
-- 4. Professores (adm.teachers)
-- Fonte única da verdade para chave Pix / BR Code + Aluguel Mensal (0 para sócios)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS adm.teachers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name TEXT NOT NULL,
  whatsapp TEXT,
  email TEXT,
  cpf TEXT,
  -- Dados bancários e Pix (fonte única da verdade para BR Code EMVCo)
  bank_name TEXT,
  bank_agency TEXT,
  bank_account TEXT,
  pix_key TEXT,
  pix_key_type TEXT CHECK (pix_key_type IS NULL OR pix_key_type IN ('cpf', 'cnpj', 'email', 'phone', 'random')),
  pix_receiver_name TEXT,             -- até 25 chars sem acento (padrão EMVCo)
  pix_city TEXT DEFAULT 'RECIFE',     -- até 15 chars sem acento (padrão EMVCo)
  -- Regras financeiras individuais
  is_partner_owner BOOLEAN NOT NULL DEFAULT false,  -- sócios isentos de aluguel
  monthly_rent NUMERIC(10, 2) NOT NULL DEFAULT 2200.00 CHECK (monthly_rent >= 0),
  rent_due_day SMALLINT NOT NULL DEFAULT 10 CHECK (rent_due_day BETWEEN 1 AND 28),
  ssa_payout_per_student NUMERIC(10, 2) NOT NULL DEFAULT 100.00 CHECK (ssa_payout_per_student >= 0),
  active BOOLEAN NOT NULL DEFAULT true,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_adm_teachers_updated_at
  BEFORE UPDATE ON adm.teachers
  FOR EACH ROW EXECUTE FUNCTION adm.touch_updated_at();

-- -----------------------------------------------------------------------------
-- 5. Cursos / Modalidades por Matéria (adm.courses)
-- Modalidades: ENEM, SSA_1, SSA_2, SSA_3, PARTICULAR
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS adm.courses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id UUID NOT NULL REFERENCES adm.subjects(id) ON DELETE RESTRICT,
  modality TEXT NOT NULL CHECK (modality IN ('ENEM', 'SSA_1', 'SSA_2', 'SSA_3', 'PARTICULAR')),
  enrollment_fee NUMERIC(10, 2) NOT NULL DEFAULT 500.00 CHECK (enrollment_fee >= 0),
  monthly_fee NUMERIC(10, 2) NOT NULL DEFAULT 350.00 CHECK (monthly_fee >= 0),
  max_discount_pct NUMERIC(5, 2) NOT NULL DEFAULT 20.00 CHECK (max_discount_pct BETWEEN 0 AND 100),
  receiver_type TEXT NOT NULL CHECK (receiver_type IN ('hp', 'teacher')),
  -- Quando há 2+ professores na matéria SSA, este professor recebe o repasse integral e distribui
  payout_recipient_teacher_id UUID REFERENCES adm.teachers(id) ON DELETE SET NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(subject_id, modality)
);

CREATE TRIGGER trg_adm_courses_updated_at
  BEFORE UPDATE ON adm.courses
  FOR EACH ROW EXECUTE FUNCTION adm.touch_updated_at();

-- Vínculo N:N de Professores por Curso/Modalidade
CREATE TABLE IF NOT EXISTS adm.course_teachers (
  course_id UUID NOT NULL REFERENCES adm.courses(id) ON DELETE CASCADE,
  teacher_id UUID NOT NULL REFERENCES adm.teachers(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (course_id, teacher_id)
);

-- -----------------------------------------------------------------------------
-- 6. Turmas e Horários Estruturados (adm.classes, adm.class_schedules)
-- Alimenta seleção na matrícula, Ata de Aula e blocos travados no Calendário
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS adm.classes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id UUID NOT NULL REFERENCES adm.courses(id) ON DELETE CASCADE,
  code TEXT NOT NULL,                 -- ex: QUI1, QUI2, MAT, FIS, BIO, LIN
  name TEXT NOT NULL,                 -- ex: Química 1 (Ter/Qui)
  teacher_id UUID REFERENCES adm.teachers(id) ON DELETE SET NULL,
  format TEXT NOT NULL DEFAULT 'presencial' CHECK (format IN ('presencial', 'online', 'hibrido')),
  max_students INTEGER,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(course_id, code)
);

CREATE TRIGGER trg_adm_classes_updated_at
  BEFORE UPDATE ON adm.classes
  FOR EACH ROW EXECUTE FUNCTION adm.touch_updated_at();

CREATE TABLE IF NOT EXISTS adm.class_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id UUID NOT NULL REFERENCES adm.classes(id) ON DELETE CASCADE,
  day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6), -- 0=Dom, 1=Seg ... 6=Sáb
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  room TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_time > start_time)
);

CREATE INDEX IF NOT EXISTS idx_adm_class_schedules_class ON adm.class_schedules(class_id);
CREATE INDEX IF NOT EXISTS idx_adm_class_schedules_day ON adm.class_schedules(day_of_week, start_time);

-- -----------------------------------------------------------------------------
-- 7. Regras de Combos (adm.combo_rules)
-- Abas SSA e ENEM, a partir de 2 matérias (2, 3, 4+)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS adm.combo_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  modality_group TEXT NOT NULL CHECK (modality_group IN ('SSA', 'ENEM')),
  subject_id UUID NOT NULL REFERENCES adm.subjects(id) ON DELETE CASCADE,
  min_subjects SMALLINT NOT NULL CHECK (min_subjects IN (2, 3, 4)), -- 4 representa "4+ matérias"
  unit_monthly_price NUMERIC(10, 2) NOT NULL CHECK (unit_monthly_price >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(modality_group, subject_id, min_subjects)
);

CREATE TRIGGER trg_adm_combo_rules_updated_at
  BEFORE UPDATE ON adm.combo_rules
  FOR EACH ROW EXECUTE FUNCTION adm.touch_updated_at();

-- -----------------------------------------------------------------------------
-- 8. Configurações do ADM (adm.settings + adm.secrets)
-- Segredos de API ficam isolados em adm.secrets (acesso apenas via service_role/server.js)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS adm.settings (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id = true),
  -- Instância Principal (clientes/cobranças): usa a mesma do CRM por padrão
  whatsapp_client_mode TEXT NOT NULL DEFAULT 'crm_shared' CHECK (whatsapp_client_mode IN ('crm_shared', 'custom')),
  whatsapp_client_instance TEXT DEFAULT '',
  -- Segunda Instância (equipe consultando/interagindo com o sistema via WhatsApp)
  whatsapp_team_instance TEXT DEFAULT '',
  whatsapp_team_phone TEXT DEFAULT '',
  whatsapp_team_status TEXT NOT NULL DEFAULT 'disconnected' CHECK (whatsapp_team_status IN ('connected', 'disconnected', 'connecting')),
  -- OpenRouter & Asaas (metadados não sensíveis)
  openrouter_model TEXT NOT NULL DEFAULT 'google/gemini-2.5-flash',
  asaas_environment TEXT NOT NULL DEFAULT 'sandbox' CHECK (asaas_environment IN ('sandbox', 'production')),
  -- WhatsApp do Mário (botão "Manda uma ideia para Mário")
  feedback_whatsapp TEXT DEFAULT '',
  -- Template padrão de mensagem de cobrança Pix
  pix_charge_template TEXT NOT NULL DEFAULT 'Olá {{nome_resp_financeiro}}! Segue o Pix da mensalidade referente a {{referencia}} no valor de {{valor}}. Você pode escanear o QR Code ou usar o código Pix Copia e Cola abaixo.',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_adm_settings_updated_at
  BEFORE UPDATE ON adm.settings
  FOR EACH ROW EXECUTE FUNCTION adm.touch_updated_at();

-- Tabela estritamente server-side (sem policy para authenticated/anon)
CREATE TABLE IF NOT EXISTS adm.secrets (
  key TEXT PRIMARY KEY,               -- 'openrouter_api_key', 'asaas_api_key', 'asaas_webhook_token'
  value TEXT NOT NULL DEFAULT '',
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- 9. Alunos (adm.students)
-- Número de matrícula sequencial automático + vínculo opcional com crm.leads
-- -----------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS adm.student_registration_seq START 1001;

CREATE TABLE IF NOT EXISTS adm.students (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  registration_number TEXT UNIQUE NOT NULL DEFAULT (
    to_char(CURRENT_DATE, 'YYYY') || lpad(nextval('adm.student_registration_seq')::text, 4, '0')
  ),
  lead_id UUID UNIQUE REFERENCES crm.leads(id) ON DELETE SET NULL,
  full_name TEXT NOT NULL,
  whatsapp TEXT,
  birth_date DATE,
  school_id UUID REFERENCES adm.schools(id) ON DELETE SET NULL,
  -- Responsável financeiro
  guardian_name TEXT,
  guardian_whatsapp TEXT,
  guardian_cpf TEXT,
  guardian_email TEXT,
  -- Configurações gerais do aluno
  format TEXT NOT NULL DEFAULT 'presencial' CHECK (format IN ('presencial', 'online', 'hibrido')),
  due_day SMALLINT NOT NULL DEFAULT 10 CHECK (due_day BETWEEN 1 AND 28),
  enrolled_at DATE NOT NULL DEFAULT CURRENT_DATE, -- meses anteriores a esta data ficam N/A
  notes TEXT,
  avatar_url TEXT,
  -- Indicadores pedagógicos e operacionais (barra inferior da ficha)
  received_handout BOOLEAN NOT NULL DEFAULT false,
  pedagogical_level SMALLINT CHECK (pedagogical_level IS NULL OR pedagogical_level BETWEEN 1 AND 3),
  -- Integração Asaas
  asaas_customer_id TEXT,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_adm_students_active ON adm.students(active);
CREATE INDEX IF NOT EXISTS idx_adm_students_school ON adm.students(school_id);
CREATE INDEX IF NOT EXISTS idx_adm_students_name ON adm.students(full_name);

CREATE TRIGGER trg_adm_students_updated_at
  BEFORE UPDATE ON adm.students
  FOR EACH ROW EXECUTE FUNCTION adm.touch_updated_at();

-- Trigger: ao vincular um lead do CRM a um aluno, marca o lead como 'matriculado' no CRM
CREATE OR REPLACE FUNCTION adm.sync_crm_lead_enrolled()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.lead_id IS NOT NULL THEN
    UPDATE crm.leads
    SET enrollment_status = 'matriculado',
        last_activity_at = now()
    WHERE id = NEW.lead_id
      AND enrollment_status <> 'matriculado';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_adm_students_sync_crm ON adm.students;
CREATE TRIGGER trg_adm_students_sync_crm
  AFTER INSERT OR UPDATE OF lead_id ON adm.students
  FOR EACH ROW EXECUTE FUNCTION adm.sync_crm_lead_enrolled();

-- -----------------------------------------------------------------------------
-- 10. Matrículas por Matéria/Turma (adm.enrollments)
-- Suporta alunos híbridos (ENEM + SSA + Particular) com desconto individual
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS adm.enrollments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES adm.students(id) ON DELETE CASCADE,
  academic_year SMALLINT NOT NULL DEFAULT EXTRACT(YEAR FROM CURRENT_DATE)::SMALLINT,
  course_id UUID NOT NULL REFERENCES adm.courses(id) ON DELETE RESTRICT,
  class_id UUID REFERENCES adm.classes(id) ON DELETE SET NULL,
  teacher_id UUID REFERENCES adm.teachers(id) ON DELETE SET NULL,
  modality TEXT NOT NULL CHECK (modality IN ('ENEM', 'SSA_1', 'SSA_2', 'SSA_3', 'PARTICULAR')),
  -- Snapshot contratual da matrícula
  base_monthly_fee NUMERIC(10, 2) NOT NULL DEFAULT 0,    -- valor padrão 1 matéria
  combo_monthly_fee NUMERIC(10, 2) NOT NULL DEFAULT 0,   -- valor após regra de combo
  discount_pct NUMERIC(5, 2) NOT NULL DEFAULT 0 CHECK (discount_pct BETWEEN 0 AND 100),
  discount_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  net_monthly_fee NUMERIC(10, 2) NOT NULL DEFAULT 0,     -- valor final mensal desta matéria
  enrollment_fee NUMERIC(10, 2) NOT NULL DEFAULT 0,
  enrolled_at DATE NOT NULL DEFAULT CURRENT_DATE,
  ended_at DATE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(student_id, academic_year, course_id)
);

CREATE INDEX IF NOT EXISTS idx_adm_enrollments_student_year ON adm.enrollments(student_id, academic_year);
CREATE INDEX IF NOT EXISTS idx_adm_enrollments_class ON adm.enrollments(class_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_adm_enrollments_modality ON adm.enrollments(academic_year, modality, status);

CREATE TRIGGER trg_adm_enrollments_updated_at
  BEFORE UPDATE ON adm.enrollments
  FOR EACH ROW EXECUTE FUNCTION adm.touch_updated_at();

-- -----------------------------------------------------------------------------
-- 11. Avaliações Pedagógicas (adm.pedagogical_evaluations)
-- AV1, AV2, AV3 (checkboxes) + campo score já previsto para a Fase 2
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS adm.pedagogical_evaluations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES adm.students(id) ON DELETE CASCADE,
  academic_year SMALLINT NOT NULL DEFAULT EXTRACT(YEAR FROM CURRENT_DATE)::SMALLINT,
  code TEXT NOT NULL CHECK (code IN ('AV1', 'AV2', 'AV3')),
  completed BOOLEAN NOT NULL DEFAULT false,
  completed_at TIMESTAMPTZ,
  score NUMERIC(5, 2),                -- reservado para lançamento de notas na Fase 2
  notes TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(student_id, academic_year, code)
);

CREATE TRIGGER trg_adm_pedagogical_evaluations_updated_at
  BEFORE UPDATE ON adm.pedagogical_evaluations
  FOR EACH ROW EXECUTE FUNCTION adm.touch_updated_at();

-- -----------------------------------------------------------------------------
-- 12. Financeiro Híbrido — Cards MAT e JAN–DEZ (adm.installments + items)
-- REGRA DE OURO:
--   * billing_scope = 'SSA': 1 card consolidado por aluno/mês (enrollment_id IS NULL)
--   * billing_scope IN ('ENEM','PARTICULAR'): 1 card por enrollment_id/mês
--   * Snapshot financeiro: gross_amount, discount_amount e net_amount congelados
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS adm.installments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES adm.students(id) ON DELETE CASCADE,
  academic_year SMALLINT NOT NULL,
  billing_scope TEXT NOT NULL CHECK (billing_scope IN ('SSA', 'ENEM', 'PARTICULAR')),
  enrollment_id UUID REFERENCES adm.enrollments(id) ON DELETE CASCADE, -- NULL para SSA consolidado
  teacher_id UUID REFERENCES adm.teachers(id) ON DELETE SET NULL,      -- preenchido para ENEM/Particular
  kind TEXT NOT NULL CHECK (kind IN ('enrollment_fee', 'tuition')),    -- 'enrollment_fee' = MAT, 'tuition' = JAN..DEZ
  reference_month SMALLINT NOT NULL CHECK (reference_month BETWEEN 0 AND 12), -- 0 = MAT, 1..12 = JAN..DEZ
  due_date DATE,
  -- Snapshot financeiro imutável após pagamento
  gross_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  discount_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  net_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('not_applicable', 'pending', 'paid', 'overdue', 'waived', 'cancelled')),
  paid_at TIMESTAMPTZ,
  paid_amount NUMERIC(10, 2),
  payment_method TEXT CHECK (payment_method IS NULL OR payment_method IN ('pix', 'boleto', 'cash', 'card', 'transfer')),
  receipt_url TEXT,
  -- Integração Asaas (SSA) e auditoria de baixa
  asaas_payment_id TEXT,
  asaas_invoice_url TEXT,
  asaas_pix_payload TEXT,
  paid_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  paid_via TEXT CHECK (paid_via IS NULL OR paid_via IN ('manual', 'ai_assisted', 'asaas_webhook')),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (billing_scope = 'SSA' AND enrollment_id IS NULL) OR
    (billing_scope IN ('ENEM', 'PARTICULAR') AND enrollment_id IS NOT NULL)
  ),
  CHECK (
    (kind = 'enrollment_fee' AND reference_month = 0) OR
    (kind = 'tuition' AND reference_month BETWEEN 1 AND 12)
  )
);

-- Índices únicos parciais para garantir UPSERT atômico sem duplicidade de cards
CREATE UNIQUE INDEX IF NOT EXISTS uq_adm_installments_ssa
  ON adm.installments(student_id, academic_year, billing_scope, kind, reference_month)
  WHERE billing_scope = 'SSA';

CREATE UNIQUE INDEX IF NOT EXISTS uq_adm_installments_partner
  ON adm.installments(student_id, academic_year, enrollment_id, kind, reference_month)
  WHERE billing_scope IN ('ENEM', 'PARTICULAR');

CREATE INDEX IF NOT EXISTS idx_adm_installments_dashboard
  ON adm.installments(academic_year, billing_scope, status, reference_month);

CREATE INDEX IF NOT EXISTS idx_adm_installments_asaas
  ON adm.installments(asaas_payment_id) WHERE asaas_payment_id IS NOT NULL;

CREATE TRIGGER trg_adm_installments_updated_at
  BEFORE UPDATE ON adm.installments
  FOR EACH ROW EXECUTE FUNCTION adm.touch_updated_at();

-- Detalhamento por matéria de cada card consolidado SSA (para auditoria + gráfico Pizza por Matéria)
CREATE TABLE IF NOT EXISTS adm.installment_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  installment_id UUID NOT NULL REFERENCES adm.installments(id) ON DELETE CASCADE,
  enrollment_id UUID REFERENCES adm.enrollments(id) ON DELETE SET NULL,
  subject_id UUID NOT NULL REFERENCES adm.subjects(id) ON DELETE RESTRICT,
  gross_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  discount_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  net_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_adm_installment_items_inst ON adm.installment_items(installment_id);

-- -----------------------------------------------------------------------------
-- 13. Financeiro dos Professores (SEM retenção: Aluguel e Repasse SSA separados)
-- -----------------------------------------------------------------------------
-- 13.1 Cards mês a mês (JAN–DEZ) de Aluguel pago pelo professor ao HP Academy
CREATE TABLE IF NOT EXISTS adm.teacher_rent_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES adm.teachers(id) ON DELETE CASCADE,
  academic_year SMALLINT NOT NULL,
  reference_month SMALLINT NOT NULL CHECK (reference_month BETWEEN 1 AND 12),
  expected_amount NUMERIC(10, 2) NOT NULL DEFAULT 2200.00, -- snapshot (0 para sócios)
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('not_applicable', 'pending', 'paid', 'overdue', 'waived')),
  paid_at TIMESTAMPTZ,
  paid_amount NUMERIC(10, 2),
  receipt_url TEXT,
  paid_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(teacher_id, academic_year, reference_month)
);

CREATE TRIGGER trg_adm_teacher_rent_payments_updated_at
  BEFORE UPDATE ON adm.teacher_rent_payments
  FOR EACH ROW EXECUTE FUNCTION adm.touch_updated_at();

-- 13.2 Registro mensal de Repasse SSA integral (R$ 100/aluno ativo por matéria)
CREATE TABLE IF NOT EXISTS adm.teacher_ssa_payouts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES adm.teachers(id) ON DELETE CASCADE,
  academic_year SMALLINT NOT NULL,
  reference_month SMALLINT NOT NULL CHECK (reference_month BETWEEN 1 AND 12),
  active_ssa_enrollments INTEGER NOT NULL DEFAULT 0,
  unit_payout NUMERIC(10, 2) NOT NULL DEFAULT 100.00,
  total_payout NUMERIC(10, 2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid')),
  paid_at TIMESTAMPTZ,
  paid_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(teacher_id, academic_year, reference_month)
);

CREATE TRIGGER trg_adm_teacher_ssa_payouts_updated_at
  BEFORE UPDATE ON adm.teacher_ssa_payouts
  FOR EACH ROW EXECUTE FUNCTION adm.touch_updated_at();

-- -----------------------------------------------------------------------------
-- 14. Atas de Aula e Controle de Presenças (adm.attendance_sessions & records)
-- Apenas alunos ativos entram na Ata; auto-save atômico via UPSERT
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS adm.attendance_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id UUID NOT NULL REFERENCES adm.classes(id) ON DELETE CASCADE,
  session_date DATE NOT NULL,
  start_time TIME,
  teacher_id UUID REFERENCES adm.teachers(id) ON DELETE SET NULL,
  notes TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(class_id, session_date)
);

CREATE TRIGGER trg_adm_attendance_sessions_updated_at
  BEFORE UPDATE ON adm.attendance_sessions
  FOR EACH ROW EXECUTE FUNCTION adm.touch_updated_at();

CREATE TABLE IF NOT EXISTS adm.attendance_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES adm.attendance_sessions(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES adm.students(id) ON DELETE CASCADE,
  present BOOLEAN NOT NULL DEFAULT false,
  marked_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(session_id, student_id)
);

CREATE INDEX IF NOT EXISTS idx_adm_attendance_records_student ON adm.attendance_records(student_id, present);

CREATE TRIGGER trg_adm_attendance_records_updated_at
  BEFORE UPDATE ON adm.attendance_records
  FOR EACH ROW EXECUTE FUNCTION adm.touch_updated_at();

-- -----------------------------------------------------------------------------
-- 15. Calendário — Aulas Particulares / Eventos Avulsos (adm.calendar_events)
-- (Turmas regulares vêm travadas de adm.class_schedules)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS adm.calendar_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type TEXT NOT NULL DEFAULT 'particular' CHECK (event_type IN ('particular', 'extra', 'block')),
  title TEXT NOT NULL,
  student_id UUID REFERENCES adm.students(id) ON DELETE SET NULL,
  teacher_id UUID REFERENCES adm.teachers(id) ON DELETE SET NULL,
  subject_id UUID REFERENCES adm.subjects(id) ON DELETE SET NULL,
  event_date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'completed', 'cancelled')),
  notes TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_via TEXT NOT NULL DEFAULT 'manual' CHECK (created_via IN ('manual', 'ai_assisted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_time > start_time)
);

CREATE INDEX IF NOT EXISTS idx_adm_calendar_events_date ON adm.calendar_events(event_date, start_time);

CREATE TRIGGER trg_adm_calendar_events_updated_at
  BEFORE UPDATE ON adm.calendar_events
  FOR EACH ROW EXECUTE FUNCTION adm.touch_updated_at();

-- -----------------------------------------------------------------------------
-- 16. Histórico de Cobranças Disparadas (adm.charge_logs)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS adm.charge_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  installment_id UUID REFERENCES adm.installments(id) ON DELETE SET NULL,
  student_id UUID NOT NULL REFERENCES adm.students(id) ON DELETE CASCADE,
  billing_scope TEXT NOT NULL CHECK (billing_scope IN ('SSA', 'ENEM', 'PARTICULAR')),
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp', 'download_pdf')),
  recipient_phone TEXT,
  amount NUMERIC(10, 2) NOT NULL,
  pix_payload TEXT,
  asaas_payment_id TEXT,
  message_body TEXT,
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('pending', 'sent', 'error')),
  error_detail TEXT,
  sent_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_adm_charge_logs_student ON adm.charge_logs(student_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 17. Assistente Conversacional IA & Auditoria Imutável
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS adm.ai_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'Nova conversa',
  source TEXT NOT NULL DEFAULT 'web' CHECK (source IN ('web', 'whatsapp_team')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_adm_ai_conversations_updated_at
  BEFORE UPDATE ON adm.ai_conversations
  FOR EACH ROW EXECUTE FUNCTION adm.touch_updated_at();

CREATE TABLE IF NOT EXISTS adm.ai_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES adm.ai_conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content TEXT NOT NULL DEFAULT '',
  attachment_url TEXT,
  attachment_mime TEXT,
  -- Card de confirmação pendente/confirmado/rejeitado (execução assistida)
  action_card JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_adm_ai_messages_conv ON adm.ai_messages(conversation_id, created_at ASC);

-- Auditoria Imutável: toda ação da IA registra quem confirmou + timestamp
CREATE TABLE IF NOT EXISTS adm.ai_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID REFERENCES adm.ai_conversations(id) ON DELETE SET NULL,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  user_name TEXT NOT NULL,
  execution_mode TEXT NOT NULL CHECK (execution_mode IN ('direct', 'assisted_confirmed', 'assisted_rejected')),
  action_type TEXT NOT NULL,          -- ex: 'mark_handout', 'add_note', 'pay_installment', 'send_charge', 'schedule_particular'
  target_table TEXT NOT NULL,
  target_id UUID,
  payload_before JSONB,
  payload_after JSONB,
  confirmed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_adm_ai_audit_logs_date ON adm.ai_audit_logs(confirmed_at DESC);

-- -----------------------------------------------------------------------------
-- 18. Row Level Security (RLS) — Obrigatório em 100% das tabelas (BD-Perfect)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'schools', 'subjects', 'teachers', 'courses', 'course_teachers',
    'classes', 'class_schedules', 'combo_rules', 'settings', 'students',
    'enrollments', 'pedagogical_evaluations', 'installments', 'installment_items',
    'teacher_rent_payments', 'teacher_ssa_payouts', 'attendance_sessions',
    'attendance_records', 'calendar_events', 'charge_logs',
    'ai_conversations', 'ai_messages'
  ] LOOP
    EXECUTE format('ALTER TABLE adm.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS "authenticated_all_%s" ON adm.%I', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY "authenticated_all_%s" ON adm.%I FOR ALL TO authenticated USING (true) WITH CHECK (true)',
      tbl, tbl
    );
  END LOOP;
END $$;

-- adm.secrets: RLS ativo SEM policy para authenticated/anon (acesso exclusivo service_role)
ALTER TABLE adm.secrets ENABLE ROW LEVEL SECURITY;

-- adm.ai_audit_logs: Imutável (apenas SELECT e INSERT para authenticated; proibido UPDATE/DELETE)
ALTER TABLE adm.ai_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "authenticated_select_ai_audit_logs" ON adm.ai_audit_logs;
CREATE POLICY "authenticated_select_ai_audit_logs"
  ON adm.ai_audit_logs FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "authenticated_insert_ai_audit_logs" ON adm.ai_audit_logs;
CREATE POLICY "authenticated_insert_ai_audit_logs"
  ON adm.ai_audit_logs FOR INSERT TO authenticated WITH CHECK (true);

-- -----------------------------------------------------------------------------
-- 19. Supabase Storage — Bucket Privado `adm-media` (comprovantes e fotos)
-- -----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'adm-media',
  'adm-media',
  false,
  15728640, -- 15 MB
  ARRAY['image/png', 'image/jpeg', 'image/webp', 'application/pdf']
)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "adm_media_auth_select" ON storage.objects;
CREATE POLICY "adm_media_auth_select"
  ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'adm-media');

DROP POLICY IF EXISTS "adm_media_auth_insert" ON storage.objects;
CREATE POLICY "adm_media_auth_insert"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'adm-media');

DROP POLICY IF EXISTS "adm_media_auth_update" ON storage.objects;
CREATE POLICY "adm_media_auth_update"
  ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'adm-media');

DROP POLICY IF EXISTS "adm_media_auth_delete" ON storage.objects;
CREATE POLICY "adm_media_auth_delete"
  ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'adm-media');

-- -----------------------------------------------------------------------------
-- 20. Supabase Realtime — Publicação das tabelas críticas
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'students', 'enrollments', 'installments', 'teacher_rent_payments',
    'attendance_records', 'calendar_events', 'ai_messages'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'adm' AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE adm.%I', tbl);
    END IF;
  END LOOP;
END $$;

-- Recarrega schema cache do PostgREST
NOTIFY pgrst, 'reload schema';
