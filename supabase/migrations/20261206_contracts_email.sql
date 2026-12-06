-- =============================================================================
-- HP Academy ADM — Migração: E-mail SMTP + Contratos Digitais com Assinatura
-- Eletrônica Simples (Lei 14.063/2020)
-- Script 100% idempotente e retrocompatível.
-- =============================================================================

-- 1. Configurações de E-mail SMTP e Template Digital do Contrato SSA
ALTER TABLE adm.settings
  ADD COLUMN IF NOT EXISTS smtp_provider TEXT NOT NULL DEFAULT 'hostinger',
  ADD COLUMN IF NOT EXISTS smtp_host TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS smtp_port INTEGER NOT NULL DEFAULT 465,
  ADD COLUMN IF NOT EXISTS smtp_secure BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS smtp_user TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS smtp_from_name TEXT NOT NULL DEFAULT 'HP Academy',
  ADD COLUMN IF NOT EXISTS ssa_contract_template TEXT NOT NULL DEFAULT
'CONTRATO DE PRESTAÇÃO DE SERVIÇOS EDUCACIONAIS — HP ACADEMY (SSA)

CONTRATANTE (Responsável Financeiro): {{nome_responsavel}}, CPF {{cpf_responsavel}}, e-mail {{email_responsavel}}, telefone {{whatsapp_responsavel}}.
ALUNO(A): {{nome_aluno}} (Matrícula #{{matricula}}).
ANO LETIVO: {{ano_letivo}}.

CLÁUSULA 1 — DO OBJETO
O presente contrato tem como objeto a prestação de serviços educacionais presenciais/híbridos no programa SSA da HP Academy, contemplando os seguintes cursos e turmas:
{{cursos_turmas}}

CLÁUSULA 2 — DOS VALORES E PAGAMENTO
O valor mensal líquido acordado é de {{valor_mensal}}, com vencimento todo dia {{dia_vencimento}} de cada mês, pago diretamente ao Caixa HP Academy via link de pagamento (PIX, Boleto ou Cartão).

CLÁUSULA 3 — DA VIGÊNCIA E CANCELAMENTO
O contrato vigora durante o ano letivo de {{ano_letivo}}, podendo ser rescindido mediante comunicação prévia à secretaria.

CLÁUSULA 4 — DO ACEITE ELETRÔNICO
As partes reconhecem a plena validade jurídica deste aceite eletrônico, nos termos da Lei nº 14.063/2020 e MP nº 2.200-2/2001, com registro de data, hora, endereço IP e código hash de autenticidade.

Recife/PE, {{data_hoje}}.';

-- 2. Template Digital do Contrato do Professor (ENEM / Parceiros)
ALTER TABLE adm.teachers
  ADD COLUMN IF NOT EXISTS contract_template TEXT NOT NULL DEFAULT '';

-- 3. Tabela de Contratos Digitais e Assinaturas Eletrônicas (adm.student_contracts)
CREATE TABLE IF NOT EXISTS adm.student_contracts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token TEXT UNIQUE NOT NULL,                        -- token individual (para PDF/acesso por contrato)
  envelope_token TEXT,                               -- token único do pacote (1 link para assinar todos)
  student_id UUID NOT NULL REFERENCES adm.students(id) ON DELETE CASCADE,
  academic_year SMALLINT NOT NULL DEFAULT EXTRACT(YEAR FROM CURRENT_DATE)::SMALLINT,
  scope TEXT NOT NULL DEFAULT 'SSA',                 -- 'SSA' ou código do curso/ENEM
  teacher_id UUID REFERENCES adm.teachers(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  rendered_body TEXT NOT NULL,                       -- snapshot imutável do contrato gerado
  document_hash TEXT NOT NULL,                       -- SHA-256 do rendered_body
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'viewed', 'signed', 'cancelled')),
  sent_channels JSONB NOT NULL DEFAULT '{}'::jsonb,  -- { "email": true, "whatsapp": true }
  recipient_name TEXT,
  recipient_email TEXT,
  recipient_phone TEXT,
  recipient_cpf TEXT,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  viewed_at TIMESTAMPTZ,
  signed_at TIMESTAMPTZ,
  signer_name TEXT,
  signer_cpf TEXT,
  signer_ip TEXT,
  signer_user_agent TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_adm_student_contracts_student
  ON adm.student_contracts(student_id, academic_year, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_adm_student_contracts_token
  ON adm.student_contracts(token);
CREATE INDEX IF NOT EXISTS idx_adm_student_contracts_envelope
  ON adm.student_contracts(envelope_token) WHERE envelope_token IS NOT NULL;

DROP TRIGGER IF EXISTS trg_adm_student_contracts_updated_at ON adm.student_contracts;
CREATE TRIGGER trg_adm_student_contracts_updated_at
  BEFORE UPDATE ON adm.student_contracts
  FOR EACH ROW EXECUTE FUNCTION adm.touch_updated_at();

-- Permissões & RLS (BD-Perfect)
GRANT ALL ON TABLE adm.student_contracts TO authenticated, service_role;

ALTER TABLE adm.student_contracts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "authenticated_all_student_contracts" ON adm.student_contracts;
CREATE POLICY "authenticated_all_student_contracts"
  ON adm.student_contracts FOR ALL TO authenticated USING (true) WITH CHECK (true);
