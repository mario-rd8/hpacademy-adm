-- =============================================================================
-- HP Academy ADM — Seed Inicial (Matérias, Combos Padrão e Configurações)
-- Execute APÓS o supabase/schema.sql no SQL Editor do Supabase.
-- =============================================================================

-- 1. Configuração Singleton inicial do ADM
INSERT INTO adm.settings (id, whatsapp_client_mode, openrouter_model, asaas_environment)
VALUES (true, 'crm_shared', 'google/gemini-2.5-flash', 'sandbox')
ON CONFLICT (id) DO NOTHING;

-- 2. Matérias iniciais (extensível no futuro: Inglês, Humanas, etc.)
INSERT INTO adm.subjects (code, name, color, position, active)
VALUES
  ('QUI', 'Química',    '#eb5b29', 1, true),
  ('MAT', 'Matemática', '#012d63', 2, true),
  ('FIS', 'Física',     '#0284c7', 3, true),
  ('BIO', 'Biologia',   '#16a34a', 4, true),
  ('LIN', 'Linguagens', '#7c3aed', 5, true)
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name,
  position = EXCLUDED.position;

-- 3. Cursos/Modalidades padrão para cada matéria (ENEM, SSA_1, SSA_2, SSA_3, PARTICULAR)
INSERT INTO adm.courses (subject_id, modality, enrollment_fee, monthly_fee, max_discount_pct, receiver_type)
SELECT
  s.id,
  m.modality,
  500.00,
  CASE WHEN s.code = 'LIN' THEN 450.00 ELSE 350.00 END,
  20.00,
  CASE WHEN m.modality IN ('SSA_1', 'SSA_2', 'SSA_3') THEN 'hp' ELSE 'teacher' END
FROM adm.subjects s
CROSS JOIN (
  VALUES ('ENEM'), ('SSA_1'), ('SSA_2'), ('SSA_3'), ('PARTICULAR')
) AS m(modality)
ON CONFLICT (subject_id, modality) DO NOTHING;

-- 4. Regras de Combos iniciais (SSA e ENEM) — editáveis na tela de Configurações
INSERT INTO adm.combo_rules (modality_group, subject_id, min_subjects, unit_monthly_price)
SELECT
  mg.modality_group,
  s.id,
  tier.min_subjects,
  CASE
    WHEN s.code = 'LIN' THEN
      CASE tier.min_subjects WHEN 2 THEN 450.00 WHEN 3 THEN 400.00 ELSE 350.00 END
    ELSE
      CASE tier.min_subjects WHEN 2 THEN 300.00 WHEN 3 THEN 240.00 ELSE 200.00 END
  END
FROM adm.subjects s
CROSS JOIN (VALUES ('SSA'), ('ENEM')) AS mg(modality_group)
CROSS JOIN (VALUES (2), (3), (4)) AS tier(min_subjects)
ON CONFLICT (modality_group, subject_id, min_subjects) DO NOTHING;

-- 5. Escolas de origem mais comuns (pode criar novas direto na matrícula)
INSERT INTO adm.schools (name)
VALUES
  ('GGE'),
  ('Colégio Santa Maria'),
  ('Outro')
ON CONFLICT (normalized_name) DO NOTHING;
