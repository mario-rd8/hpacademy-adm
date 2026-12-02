-- =============================================================================
-- Migration: Fluxo de Reserva de Vaga Remota (adm.reservations)
-- Suporta:
--   * Modo A — Link Único via CRM (/reserva/:token) com trava atômica de uso único
--   * Modo B — Link Fixo Genérico (/reserva) com trava anti-duplicidade (ano + CPF + aluno)
-- Segurança: RLS fechado para authenticated; acesso público exclusivamente via server.js.
-- =============================================================================

CREATE TABLE IF NOT EXISTS adm.reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token TEXT UNIQUE NOT NULL DEFAULT replace(gen_random_uuid()::text, '-', ''),
  source TEXT NOT NULL DEFAULT 'link_publico'
    CHECK (source IN ('crm_link', 'link_publico')),
  lead_id UUID REFERENCES crm.leads(id) ON DELETE SET NULL,
  academic_year SMALLINT NOT NULL DEFAULT EXTRACT(YEAR FROM CURRENT_DATE)::SMALLINT,
  status TEXT NOT NULL DEFAULT 'reserva_pendente'
    CHECK (status IN ('link_gerado', 'reserva_pendente', 'convertida', 'cancelada')),

  -- Pré-preenchimento (quando gerado a partir do CRM)
  prefill_name TEXT,
  prefill_phone TEXT,

  -- Dados preenchidos pelo responsável (sem escola de origem e sem valores financeiros)
  student_name TEXT,
  student_whatsapp TEXT,
  birth_date DATE,
  guardian_name TEXT,
  guardian_whatsapp TEXT,
  guardian_cpf TEXT,
  guardian_email TEXT,
  due_day SMALLINT DEFAULT 10 CHECK (due_day IS NULL OR due_day BETWEEN 1 AND 28),
  notes TEXT,

  -- Seleção de cursos/turmas escolhidos pelo responsável:
  -- [{ course_id, class_id, modality, label }]
  selected_courses JSONB NOT NULL DEFAULT '[]'::jsonb,

  -- Chave anti-duplicidade para o link fixo: "<ano>|<cpf_11_digitos>|<nome_aluno_normalizado>"
  dedupe_key TEXT,

  -- Conversão em matrícula efetiva no ADM
  converted_student_id UUID REFERENCES adm.students(id) ON DELETE SET NULL,
  submitted_at TIMESTAMPTZ,
  converted_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Trava anti-duplicidade para reservas ativas no mesmo ano letivo (permite irmãos com nomes diferentes)
CREATE UNIQUE INDEX IF NOT EXISTS uq_adm_reservations_dedupe_active
  ON adm.reservations(dedupe_key)
  WHERE dedupe_key IS NOT NULL AND status IN ('reserva_pendente', 'convertida');

CREATE INDEX IF NOT EXISTS idx_adm_reservations_status
  ON adm.reservations(status, submitted_at DESC NULLS LAST);

CREATE INDEX IF NOT EXISTS idx_adm_reservations_lead
  ON adm.reservations(lead_id) WHERE lead_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_adm_reservations_updated_at ON adm.reservations;
CREATE TRIGGER trg_adm_reservations_updated_at
  BEFORE UPDATE ON adm.reservations
  FOR EACH ROW EXECUTE FUNCTION adm.touch_updated_at();

-- Permissões & RLS (fechado para authenticated; rotas públicas usam service_role via server.js)
GRANT ALL ON TABLE adm.reservations TO authenticated, service_role;

ALTER TABLE adm.reservations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "authenticated_all_reservations" ON adm.reservations;
CREATE POLICY "authenticated_all_reservations"
  ON adm.reservations FOR ALL TO authenticated
  USING (true) WITH CHECK (true);

-- Realtime para a aba Reservas atualizar automaticamente na tela da equipe
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'adm'
      AND tablename = 'reservations'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE adm.reservations;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
