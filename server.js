import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DIST_DIR = path.join(__dirname, 'dist');
const PORT = Number(process.env.PORT || 3000);

const SUPABASE_URL = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const EVOLUTION_API_URL = (process.env.EVOLUTION_API_URL || '').replace(/\/+$/, '');
const EVOLUTION_API_KEY = process.env.EVOLUTION_API_KEY || '';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

async function supabaseRest(schema, restPath, options = {}) {
  const { method = 'GET', body, prefer } = options;
  const headers = {
    apikey: SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    'Accept-Profile': schema,
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    headers['Content-Profile'] = schema;
  }
  if (prefer) headers.Prefer = prefer;

  return fetch(`${SUPABASE_URL}/rest/v1/${restPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

async function verifyUserToken(req) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token || !SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return null;

  try {
    const resp = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${token}`,
      },
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  }
}

async function upsertSecret(key, value, userId) {
  const resp = await supabaseRest('adm', 'secrets?on_conflict=key', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates,return=minimal',
    body: [{ key, value, updated_by: userId, updated_at: new Date().toISOString() }],
  });
  if (!resp.ok) {
    throw new Error(`Falha ao salvar segredo ${key}: ${resp.status}`);
  }
}

async function getSecretValue(key, envFallback) {
  if (SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY) {
    const resp = await supabaseRest('adm', `secrets?key=eq.${encodeURIComponent(key)}&select=value`);
    if (resp.ok) {
      const rows = await resp.json();
      if (rows?.[0]?.value) return rows[0].value;
    }
  }
  return envFallback || '';
}

async function getSecretsStatus() {
  const [openrouter, asaas] = await Promise.all([
    getSecretValue('openrouter_api_key', process.env.OPENROUTER_API_KEY),
    getSecretValue('asaas_api_key', process.env.ASAAS_API_KEY),
  ]);
  return {
    openrouter_configured: Boolean(openrouter),
    asaas_configured: Boolean(asaas),
  };
}

async function resolveClientWhatsAppInstance() {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return '';
  const [admResp, crmResp] = await Promise.all([
    supabaseRest('adm', 'settings?id=eq.true&select=whatsapp_client_mode,whatsapp_client_instance'),
    supabaseRest('crm', 'whatsapp_settings?id=eq.true&select=instance_name'),
  ]);
  const admCfg = admResp.ok ? (await admResp.json())?.[0] : null;
  const crmCfg = crmResp.ok ? (await crmResp.json())?.[0] : null;

  if (admCfg?.whatsapp_client_mode === 'custom' && admCfg.whatsapp_client_instance) {
    return admCfg.whatsapp_client_instance;
  }
  return crmCfg?.instance_name || admCfg?.whatsapp_client_instance || '';
}

async function writeAiAuditLog(entry) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return;
  await supabaseRest('adm', 'ai_audit_logs', {
    method: 'POST',
    prefer: 'return=minimal',
    body: [entry],
  });
}

async function buildDatabaseContextSnapshot() {
  const year = new Date().getFullYear();
  const today = new Date().toISOString().slice(0, 10);

  const [stuRes, teaRes, subRes, enrRes, instRes, evRes] = await Promise.all([
    supabaseRest(
      'adm',
      'students?select=id,registration_number,full_name,whatsapp,guardian_name,guardian_whatsapp,active,received_handout,pedagogical_level&order=full_name&limit=300'
    ),
    supabaseRest('adm', 'teachers?select=id,full_name,monthly_rent,is_partner_owner,active&limit=100'),
    supabaseRest('adm', 'subjects?select=id,code,name&eq.active=true'),
    supabaseRest(
      'adm',
      `enrollments?select=id,student_id,course_id,teacher_id,modality,net_monthly_fee,discount_pct,status&academic_year=eq.${year}&status=eq.active&limit=600`
    ),
    supabaseRest(
      'adm',
      `installments?select=id,student_id,billing_scope,reference_month,due_date,net_amount,status&academic_year=eq.${year}&status=in.(pending,overdue)&order=due_date&limit=500`
    ),
    supabaseRest(
      'adm',
      `calendar_events?select=id,title,student_id,teacher_id,event_date,start_time,end_time,status&event_date=gte.${today}&status=eq.scheduled&order=event_date&limit=80`
    ),
  ]);

  const students = stuRes.ok ? await stuRes.json() : [];
  const teachers = teaRes.ok ? await teaRes.json() : [];
  const subjects = subRes.ok ? await subRes.json() : [];
  const enrollments = enrRes.ok ? await enrRes.json() : [];
  const pendingInstallments = instRes.ok ? await instRes.json() : [];
  const upcomingEvents = evRes.ok ? await evRes.json() : [];

  return {
    today,
    academicYear: year,
    students,
    teachers,
    subjects,
    enrollments,
    pendingInstallments,
    upcomingEvents,
  };
}

async function runOpenRouterAssistant({ userMessage, history = [], attachmentDataUrl, context }) {
  const apiKey = await getSecretValue('openrouter_api_key', process.env.OPENROUTER_API_KEY);
  if (!apiKey) {
    throw new Error(
      'Chave API do OpenRouter não configurada. Adicione em Configurações > API OpenRouter.'
    );
  }

  const cfgResp = await supabaseRest('adm', 'settings?id=eq.true&select=openrouter_model,agent_rules');
  const cfgRow = cfgResp.ok ? (await cfgResp.json())?.[0] : null;
  const model = cfgRow?.openrouter_model || 'google/gemini-2.5-flash';
  const customAgentRules = (cfgRow?.agent_rules || '').trim();

  const systemPrompt = `Você é o Assistente Administrativo e Financeiro do HP Academy (módulo ADM).
Responda SEMPRE em português do Brasil, de forma objetiva, clara e baseada EXCLUSIVAMENTE nos dados reais fornecidos em CONTEXTO_BD.
${customAgentRules ? `\nREGRAS PERSONALIZADAS DO HP ACADEMY (SIGA RIGOROSAMENTE):\n${customAgentRules}\n` : ''}
REGRAS DE SEGURANÇA INEGOCIÁVEIS:
1. PROIBIDO deletar registros (DELETE), executar ações em massa ou alterar regras financeiras/combos. Se pedirem isso, recuse educadamente explicando a restrição de segurança.
2. EXECUÇÃO DIRETA (pode retornar em direct_action se o usuário pedir explicitamente):
   - "mark_handout": marcar entrega de apostila de 1 aluno ({ student_id, student_name, received_handout: true })
   - "add_student_note": adicionar observação leve na ficha de 1 aluno ({ student_id, student_name, note })
3. EXECUÇÃO ASSISTIDA (OBRIGATÓRIO retornar em action_card para confirmação humana):
   - "pay_installment": ao analisar comprovante de pagamento (imagem/PDF) ou pedido de baixa de parcela ({ installment_id, student_id, student_name, billing_scope, reference_month, amount, summary })
   - "schedule_particular": agendar aula particular ({ title, student_id, student_name, teacher_id, teacher_name, event_date, start_time, end_time, summary })
   - "open_billing": preparar disparo de cobrança para 1 aluno ({ student_id, student_name, summary })
   - "prefill_student": pré-preencher cadastro de novo aluno ({ full_name, whatsapp, guardian_name, summary })

FORMATO DE RESPOSTA OBRIGATÓRIO (JSON puro, sem markdown fora do JSON):
{
  "reply": "texto claro em português respondendo ao usuário",
  "direct_action": null | { "type": "mark_handout" | "add_student_note", "payload": { ... } },
  "action_card": null | {
    "type": "pay_installment" | "schedule_particular" | "open_billing" | "prefill_student",
    "title": "título curto do card",
    "summary": "resumo do que será executado ao confirmar",
    "payload": { ... }
  }
}

CONTEXTO_BD:
${JSON.stringify(context)}`;

  const messages = [
    { role: 'system', content: systemPrompt },
    ...history.slice(-6).map((m) => ({ role: m.role, content: m.content })),
  ];

  if (attachmentDataUrl && typeof attachmentDataUrl === 'string') {
    messages.push({
      role: 'user',
      content: [
        {
          type: 'text',
          text:
            userMessage ||
            'Analise este comprovante de pagamento, identifique o aluno/responsável, valor e mês correspondente em pendingInstallments e proponha um action_card de pay_installment.',
        },
        {
          type: 'image_url',
          image_url: { url: attachmentDataUrl },
        },
      ],
    });
  } else {
    messages.push({ role: 'user', content: userMessage });
  }

  const resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://adm.hpacademy.com.br',
      'X-Title': 'HP Academy ADM',
    },
    body: JSON.stringify({
      model,
      messages,
      response_format: { type: 'json_object' },
      temperature: 0.2,
    }),
  });

  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data?.error?.message || `Erro OpenRouter (${resp.status}).`);
  }

  const rawContent = data?.choices?.[0]?.message?.content || '{}';
  try {
    const parsed = JSON.parse(rawContent);
    return {
      reply: parsed.reply || 'Pronto! Como posso ajudar?',
      direct_action: parsed.direct_action || null,
      action_card: parsed.action_card || null,
    };
  } catch {
    return { reply: rawContent, direct_action: null, action_card: null };
  }
}

async function handleAsaasWebhook(req, res) {
  const body = await readJsonBody(req);
  const event = body?.event;
  const payment = body?.payment;

  if (!payment?.id) {
    return sendJson(res, 200, { received: true, ignored: true });
  }

  if (event === 'PAYMENT_RECEIVED' || event === 'PAYMENT_CONFIRMED') {
    await supabaseRest('adm', `installments?asaas_payment_id=eq.${encodeURIComponent(payment.id)}`, {
      method: 'PATCH',
      body: {
        status: 'paid',
        paid_at: payment.paymentDate
          ? new Date(payment.paymentDate).toISOString()
          : new Date().toISOString(),
        paid_amount: Number(payment.value) || null,
        paid_via: 'asaas_webhook',
        payment_method: payment.billingType === 'BOLETO' ? 'boleto' : 'pix',
      },
    });
  }

  return sendJson(res, 200, { received: true });
}

function isValidCpf(raw) {
  const cpf = String(raw || '').replace(/\D/g, '');
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(cpf[i]) * (10 - i);
  let d1 = (sum * 10) % 11;
  if (d1 === 10) d1 = 0;
  if (d1 !== Number(cpf[9])) return false;
  sum = 0;
  for (let i = 0; i < 10; i++) sum += Number(cpf[i]) * (11 - i);
  let d2 = (sum * 10) % 11;
  if (d2 === 10) d2 = 0;
  return d2 === Number(cpf[10]);
}

function normalizeNameForDedupe(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizeBrPhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  return digits;
}

async function handlePublicReservationCatalog(_req, res) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return sendJson(res, 503, { error: 'Serviço temporariamente indisponível.' });
  }
  const [subRes, crsRes, clsRes, schRes] = await Promise.all([
    supabaseRest('adm', 'subjects?select=id,code,name,color,position&active=eq.true&order=position'),
    supabaseRest('adm', 'courses?select=id,subject_id,modality&active=eq.true'),
    supabaseRest('adm', 'classes?select=id,course_id,code,name,format&active=eq.true&order=code'),
    supabaseRest('adm', 'class_schedules?select=class_id,day_of_week,start_time,end_time&order=day_of_week,start_time'),
  ]);

  return sendJson(res, 200, {
    subjects: subRes.ok ? await subRes.json() : [],
    courses: crsRes.ok ? await crsRes.json() : [],
    classes: clsRes.ok ? await clsRes.json() : [],
    schedules: schRes.ok ? await schRes.json() : [],
  });
}

async function handlePublicReservationToken(token, res) {
  const cleanToken = String(token || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleanToken) {
    return sendJson(res, 404, { notFound: true, error: 'Link de reserva inválido.' });
  }

  const resp = await supabaseRest(
    'adm',
    `reservations?token=eq.${encodeURIComponent(cleanToken)}&select=id,status,prefill_name,prefill_phone,student_name,submitted_at`
  );
  const row = resp.ok ? (await resp.json())?.[0] : null;
  if (!row) {
    return sendJson(res, 404, { notFound: true, error: 'Link de reserva não encontrado.' });
  }

  if (row.status !== 'link_gerado') {
    return sendJson(res, 200, {
      alreadySubmitted: true,
      studentName: row.student_name || row.prefill_name || '',
      submittedAt: row.submitted_at,
    });
  }

  return sendJson(res, 200, {
    alreadySubmitted: false,
    prefill: {
      name: row.prefill_name || '',
      phone: row.prefill_phone || '',
    },
  });
}

async function handlePublicReservationSubmit(req, res) {
  const body = await readJsonBody(req);
  const token = typeof body.token === 'string' && body.token.trim() ? body.token.trim() : null;
  const studentName = String(body.student_name || '').trim();
  const studentWhatsapp = normalizeBrPhone(body.student_whatsapp);
  const birthDate = body.birth_date ? String(body.birth_date).slice(0, 10) : null;
  const guardianName = String(body.guardian_name || '').trim();
  const guardianWhatsapp = normalizeBrPhone(body.guardian_whatsapp);
  const guardianCpf = String(body.guardian_cpf || '').replace(/\D/g, '');
  const guardianEmail = String(body.guardian_email || '').trim();
  const dueDay = Math.min(28, Math.max(1, Number(body.due_day) || 10));
  const notes = String(body.notes || '').trim() || null;
  const selectedCourses = Array.isArray(body.selected_courses) ? body.selected_courses : [];

  if (!studentName || studentName.length < 3) {
    return sendJson(res, 400, { error: 'Informe o nome completo do aluno.' });
  }
  if (!guardianName || guardianName.length < 3) {
    return sendJson(res, 400, { error: 'Informe o nome do responsável financeiro.' });
  }
  if (!guardianWhatsapp || guardianWhatsapp.length < 12) {
    return sendJson(res, 400, { error: 'Informe um WhatsApp válido do responsável financeiro.' });
  }
  if (!isValidCpf(guardianCpf)) {
    return sendJson(res, 400, { error: 'Informe um CPF válido do responsável financeiro.' });
  }
  if (selectedCourses.length === 0) {
    return sendJson(res, 400, { error: 'Selecione pelo menos um curso ou turma de interesse.' });
  }

  const academicYear = new Date().getFullYear();
  const dedupeKey = `${academicYear}|${guardianCpf}|${normalizeNameForDedupe(studentName)}`;
  const nowIso = new Date().toISOString();

  // MODO A: Link Único via CRM (/reserva/:token)
  if (token) {
    const patchResp = await supabaseRest(
      'adm',
      `reservations?token=eq.${encodeURIComponent(token)}&status=eq.link_gerado`,
      {
        method: 'PATCH',
        prefer: 'return=representation',
        body: {
          status: 'reserva_pendente',
          academic_year: academicYear,
          student_name: studentName,
          student_whatsapp: studentWhatsapp || null,
          birth_date: birthDate,
          guardian_name: guardianName,
          guardian_whatsapp: guardianWhatsapp,
          guardian_cpf: guardianCpf,
          guardian_email: guardianEmail || null,
          due_day: dueDay,
          notes,
          selected_courses: selectedCourses,
          dedupe_key: dedupeKey,
          submitted_at: nowIso,
        },
      }
    );

    if (patchResp.status === 409) {
      return sendJson(res, 409, {
        duplicate: true,
        error:
          'Já recebemos uma reserva para este aluno com este CPF neste ano letivo. Nossa equipe entrará em contato pelo WhatsApp.',
      });
    }

    const updatedRows = patchResp.ok ? await patchResp.json() : [];
    const updated = updatedRows?.[0];
    if (!updated) {
      return sendJson(res, 409, {
        alreadySubmitted: true,
        error: 'Este link de reserva já foi utilizado anteriormente.',
      });
    }

    // Opção A: Se veio do CRM, move o lead para a coluna "Ganho" (enrollment_status = 'pendente') + nota na timeline
    if (updated.lead_id) {
      try {
        const stResp = await supabaseRest('crm', 'stages?select=id,slug,name');
        const stages = stResp.ok ? await stResp.json() : [];
        const wonStage = stages.find((s) => {
          const txt = `${s.slug || ''} ${s.name || ''}`.toLowerCase();
          return txt.includes('ganho') || txt.includes('won');
        });

        if (wonStage?.id) {
          await supabaseRest('crm', `leads?id=eq.${encodeURIComponent(updated.lead_id)}`, {
            method: 'PATCH',
            body: { stage_id: wonStage.id, last_activity_at: nowIso },
          });
        }

        const courseLabels = selectedCourses.map((c) => c.label || c.modality).join(', ');
        await supabaseRest('crm', 'lead_notes', {
          method: 'POST',
          prefer: 'return=minimal',
          body: [
            {
              lead_id: updated.lead_id,
              author_name: 'Reserva Remota ADM',
              content: `✅ Reserva de vaga remota preenchida para ${studentName} (Resp.: ${guardianName}). Cursos escolhidos: ${courseLabels}.`,
            },
          ],
        });
      } catch (crmErr) {
        console.error('[Reservation CRM Sync Error]', crmErr);
      }
    }

    return sendJson(res, 200, { ok: true, id: updated.id });
  }

  // MODO B: Link Fixo Genérico (/reserva) — sem envio para o CRM
  const dupCheck = await supabaseRest(
    'adm',
    `reservations?dedupe_key=eq.${encodeURIComponent(dedupeKey)}&status=in.(reserva_pendente,convertida)&select=id`
  );
  const existingDup = dupCheck.ok ? await dupCheck.json() : [];
  if (existingDup.length > 0) {
    return sendJson(res, 409, {
      duplicate: true,
      error:
        'Já recebemos uma reserva para este aluno com este CPF neste ano letivo. Nossa equipe entrará em contato pelo WhatsApp.',
    });
  }

  const insResp = await supabaseRest('adm', 'reservations', {
    method: 'POST',
    prefer: 'return=representation',
    body: [
      {
        source: 'link_publico',
        status: 'reserva_pendente',
        academic_year: academicYear,
        student_name: studentName,
        student_whatsapp: studentWhatsapp || null,
        birth_date: birthDate,
        guardian_name: guardianName,
        guardian_whatsapp: guardianWhatsapp,
        guardian_cpf: guardianCpf,
        guardian_email: guardianEmail || null,
        due_day: dueDay,
        notes,
        selected_courses: selectedCourses,
        dedupe_key: dedupeKey,
        submitted_at: nowIso,
      },
    ],
  });

  if (insResp.status === 409) {
    return sendJson(res, 409, {
      duplicate: true,
      error:
        'Já recebemos uma reserva para este aluno com este CPF neste ano letivo. Nossa equipe entrará em contato pelo WhatsApp.',
    });
  }

  if (!insResp.ok) {
    const detail = await insResp.text();
    return sendJson(res, 500, { error: `Erro ao registrar reserva: ${detail}` });
  }

  const created = (await insResp.json())?.[0];
  return sendJson(res, 200, { ok: true, id: created?.id });
}

// Webhook da Segunda Instância Evolution API (Equipe consultando o sistema via WhatsApp)
async function handleTeamWhatsAppWebhook(req, res) {
  const body = await readJsonBody(req);
  const msgData = body?.data;
  const key = msgData?.key;

  if (!key || key.fromMe) {
    return sendJson(res, 200, { ok: true, ignored: true });
  }

  const remoteJid = String(key.remoteJid || '');
  const senderPhone = remoteJid.replace(/@.*/, '').replace(/\D/g, '');
  const text =
    msgData?.message?.conversation ||
    msgData?.message?.extendedTextMessage?.text ||
    '';

  if (!senderPhone || !text.trim()) {
    return sendJson(res, 200, { ok: true, ignored: true });
  }

  // Autorização estrita: só responde telefones cadastrados na equipe (crm.profiles)
  const profResp = await supabaseRest(
    'crm',
    `profiles?phone=eq.${encodeURIComponent(senderPhone)}&select=id,full_name`
  );
  const profile = profResp.ok ? (await profResp.json())?.[0] : null;
  if (!profile) {
    return sendJson(res, 200, { ok: true, unauthorized_sender: true });
  }

  const cfgResp = await supabaseRest('adm', 'settings?id=eq.true&select=whatsapp_team_instance');
  const teamInstance = cfgResp.ok ? (await cfgResp.json())?.[0]?.whatsapp_team_instance : '';
  if (!teamInstance || !EVOLUTION_API_URL || !EVOLUTION_API_KEY) {
    return sendJson(res, 200, { ok: true, missing_team_instance: true });
  }

  try {
    const context = await buildDatabaseContextSnapshot();
    const aiResult = await runOpenRouterAssistant({
      userMessage: text.trim(),
      context,
    });

    await fetch(`${EVOLUTION_API_URL}/message/sendText/${encodeURIComponent(teamInstance)}`, {
      method: 'POST',
      headers: { apikey: EVOLUTION_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ number: senderPhone, text: aiResult.reply }),
    });
  } catch (err) {
    console.error('[Team WhatsApp AI Error]', err);
  }

  return sendJson(res, 200, { ok: true });
}

async function handleApi(req, res, pathname) {
  if (pathname === '/api/health' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, service: 'hp-academy-adm' });
  }

  // Webhooks públicos & Rotas públicas de Reserva de Vaga Remota
  if (pathname === '/api/asaas/webhook' && req.method === 'POST') {
    return handleAsaasWebhook(req, res);
  }
  if (pathname === '/api/whatsapp/team-webhook' && req.method === 'POST') {
    return handleTeamWhatsAppWebhook(req, res);
  }
  if (pathname === '/api/public/reservation/catalog' && req.method === 'GET') {
    return handlePublicReservationCatalog(req, res);
  }
  if (pathname.startsWith('/api/public/reservation/token/') && req.method === 'GET') {
    const token = pathname.slice('/api/public/reservation/token/'.length);
    return handlePublicReservationToken(token, res);
  }
  if (pathname === '/api/public/reservation/submit' && req.method === 'POST') {
    return handlePublicReservationSubmit(req, res);
  }

  // Rotas autenticadas (JWT Supabase)
  const user = await verifyUserToken(req);
  if (!user) {
    return sendJson(res, 401, { error: 'Sessão inválida ou não autenticada.' });
  }

  // ---------------------------------------------------------------------------
  // Assistente Conversacional IA (OpenRouter)
  // ---------------------------------------------------------------------------
  if (pathname === '/api/ai/chat' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const { message, history, attachmentDataUrl, userName } = body;

    const context = await buildDatabaseContextSnapshot();
    const ai = await runOpenRouterAssistant({
      userMessage: message || '',
      history: Array.isArray(history) ? history : [],
      attachmentDataUrl: attachmentDataUrl || null,
      context,
    });

    // Execução direta segura (apenas registros leves permitidos)
    if (ai.direct_action?.type === 'mark_handout' && ai.direct_action.payload?.student_id) {
      const sid = ai.direct_action.payload.student_id;
      await supabaseRest('adm', `students?id=eq.${encodeURIComponent(sid)}`, {
        method: 'PATCH',
        body: { received_handout: true },
      });
      await writeAiAuditLog({
        user_id: user.id,
        user_name: userName || user.email || 'Equipe',
        execution_mode: 'direct',
        action_type: 'mark_handout',
        target_table: 'adm.students',
        target_id: sid,
        payload_after: { received_handout: true },
      });
    } else if (
      ai.direct_action?.type === 'add_student_note' &&
      ai.direct_action.payload?.student_id &&
      ai.direct_action.payload?.note
    ) {
      const sid = ai.direct_action.payload.student_id;
      const curResp = await supabaseRest('adm', `students?id=eq.${encodeURIComponent(sid)}&select=notes`);
      const curNotes = curResp.ok ? (await curResp.json())?.[0]?.notes || '' : '';
      const nextNotes = curNotes
        ? `${curNotes}\n[${new Date().toLocaleDateString('pt-BR')}] ${ai.direct_action.payload.note}`
        : `[${new Date().toLocaleDateString('pt-BR')}] ${ai.direct_action.payload.note}`;

      await supabaseRest('adm', `students?id=eq.${encodeURIComponent(sid)}`, {
        method: 'PATCH',
        body: { notes: nextNotes },
      });
      await writeAiAuditLog({
        user_id: user.id,
        user_name: userName || user.email || 'Equipe',
        execution_mode: 'direct',
        action_type: 'add_student_note',
        target_table: 'adm.students',
        target_id: sid,
        payload_before: { notes: curNotes },
        payload_after: { notes: nextNotes },
      });
    }

    return sendJson(res, 200, {
      reply: ai.reply,
      actionCard: ai.action_card
        ? { ...ai.action_card, status: 'pending' }
        : null,
      didMutate: Boolean(ai.direct_action),
    });
  }

  // Confirmação humana obrigatória de ações assistidas + auditoria imutável
  if (pathname === '/api/ai/confirm' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const { actionCard, approved, userName } = body;

    if (!actionCard?.type) {
      return sendJson(res, 400, { error: 'Card de ação inválido.' });
    }

    if (!approved) {
      await writeAiAuditLog({
        user_id: user.id,
        user_name: userName || user.email || 'Equipe',
        execution_mode: 'assisted_rejected',
        action_type: actionCard.type,
        target_table: 'adm.action_card',
        payload_before: actionCard.payload || null,
      });
      return sendJson(res, 200, { ok: true, status: 'rejected' });
    }

    const p = actionCard.payload || {};

    if (actionCard.type === 'pay_installment' && p.installment_id) {
      const beforeResp = await supabaseRest(
        'adm',
        `installments?id=eq.${encodeURIComponent(p.installment_id)}&select=*`
      );
      const beforeRow = beforeResp.ok ? (await beforeResp.json())?.[0] : null;
      if (!beforeRow) {
        return sendJson(res, 404, { error: 'Parcela não encontrada para baixa.' });
      }

      const patch = {
        status: 'paid',
        paid_at: new Date().toISOString(),
        paid_amount: Number(p.amount) || Number(beforeRow.net_amount),
        paid_by_user_id: user.id,
        paid_via: 'ai_assisted',
      };
      await supabaseRest('adm', `installments?id=eq.${encodeURIComponent(p.installment_id)}`, {
        method: 'PATCH',
        body: patch,
      });
      await writeAiAuditLog({
        user_id: user.id,
        user_name: userName || user.email || 'Equipe',
        execution_mode: 'assisted_confirmed',
        action_type: 'pay_installment',
        target_table: 'adm.installments',
        target_id: p.installment_id,
        payload_before: { status: beforeRow.status, paid_amount: beforeRow.paid_amount },
        payload_after: patch,
      });
      return sendJson(res, 200, { ok: true, status: 'confirmed', message: 'Baixa financeira registrada com auditoria!' });
    }

    if (actionCard.type === 'schedule_particular' && p.event_date && p.start_time && p.end_time) {
      const insertRow = {
        event_type: 'particular',
        title: p.title || `Aula Particular — ${p.student_name || 'Aluno'}`,
        student_id: p.student_id || null,
        teacher_id: p.teacher_id || null,
        event_date: p.event_date,
        start_time: p.start_time,
        end_time: p.end_time,
        created_by: user.id,
        created_via: 'ai_assisted',
      };
      const insResp = await supabaseRest('adm', 'calendar_events', {
        method: 'POST',
        prefer: 'return=representation',
        body: [insertRow],
      });
      const created = insResp.ok ? (await insResp.json())?.[0] : null;
      await writeAiAuditLog({
        user_id: user.id,
        user_name: userName || user.email || 'Equipe',
        execution_mode: 'assisted_confirmed',
        action_type: 'schedule_particular',
        target_table: 'adm.calendar_events',
        target_id: created?.id || null,
        payload_after: insertRow,
      });
      return sendJson(res, 200, { ok: true, status: 'confirmed', message: 'Aula particular agendada no Calendário!' });
    }

    return sendJson(res, 200, { ok: true, status: 'confirmed' });
  }

  // ---------------------------------------------------------------------------
  // Gestão de Usuários da Equipe (Telefone + Senha no Supabase Auth + crm.profiles)
  // ---------------------------------------------------------------------------
  if (pathname === '/api/admin/users' && req.method === 'GET') {
    const resp = await supabaseRest(
      'crm',
      'profiles?select=id,full_name,phone,email,role,avatar_url,created_at&order=full_name'
    );
    const list = resp.ok ? await resp.json() : [];
    return sendJson(res, 200, { users: list });
  }

  if (pathname === '/api/admin/users' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const fullName = String(body.full_name || '').trim();
    const cleanPhone = normalizeBrPhone(body.phone);
    const password = String(body.password || '').trim();
    const role = String(body.role || 'atendente').trim() || 'atendente';
    const contactEmail = String(body.email || '').trim() || null;

    if (!fullName || cleanPhone.length < 12 || password.length < 6) {
      return sendJson(res, 400, {
        error: 'Informe nome completo, telefone válido com DDD e senha com no mínimo 6 caracteres.',
      });
    }

    const virtualEmail = `${cleanPhone}@hpacademy.crm`;
    const authResp = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: virtualEmail,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName, phone: cleanPhone, role },
      }),
    });

    const authData = await authResp.json();
    if (!authResp.ok || !authData?.id) {
      return sendJson(res, 400, {
        error: authData?.msg || authData?.message || 'Não foi possível criar o usuário (telefone já cadastrado?).',
      });
    }

    const profResp = await supabaseRest('crm', 'profiles?on_conflict=id', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=representation',
      body: [
        {
          id: authData.id,
          full_name: fullName,
          phone: cleanPhone,
          email: contactEmail,
          role,
        },
      ],
    });
    if (!profResp.ok) {
      const detail = await profResp.text();
      return sendJson(res, 500, { error: `Usuário criado no Auth, mas falhou ao gravar perfil: ${detail}` });
    }
    const createdProfile = (await profResp.json())?.[0];
    return sendJson(res, 200, { ok: true, user: createdProfile });
  }

  if (pathname.startsWith('/api/admin/users/') && req.method === 'DELETE') {
    const targetId = pathname.slice('/api/admin/users/'.length).trim();
    if (!targetId || targetId === user.id) {
      return sendJson(res, 400, { error: 'Não é possível excluir o próprio usuário logado.' });
    }
    const delResp = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${encodeURIComponent(targetId)}`, {
      method: 'DELETE',
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      },
    });
    if (!delResp.ok) {
      return sendJson(res, 502, { error: 'Falha ao excluir usuário no Supabase Auth.' });
    }
    return sendJson(res, 200, { ok: true });
  }

  // ---------------------------------------------------------------------------
  // Puxar foto de perfil do WhatsApp via Evolution API
  // ---------------------------------------------------------------------------
  if (pathname === '/api/whatsapp/profile-pic' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const cleanPhone = normalizeBrPhone(body.phone);
    if (cleanPhone.length < 12) {
      return sendJson(res, 400, { error: 'Informe um número de WhatsApp válido com DDD.' });
    }
    const instanceName = await resolveClientWhatsAppInstance();
    if (!EVOLUTION_API_URL || !EVOLUTION_API_KEY || !instanceName) {
      return sendJson(res, 503, { error: 'Evolution API ou instância WhatsApp não configurada.' });
    }
    const evoResp = await fetch(
      `${EVOLUTION_API_URL}/chat/fetchProfilePictureUrl/${encodeURIComponent(instanceName)}`,
      {
        method: 'POST',
        headers: { apikey: EVOLUTION_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ number: cleanPhone }),
      }
    );
    const evoData = await evoResp.json().catch(() => ({}));
    const picUrl = evoData?.profilePictureUrl || evoData?.picture || evoData?.url || null;
    if (!evoResp.ok || !picUrl) {
      return sendJson(res, 404, {
        error: 'Foto do WhatsApp indisponível (privacidade do contato ou número sem foto).',
      });
    }
    return sendJson(res, 200, { ok: true, profilePictureUrl: picUrl });
  }

  // ---------------------------------------------------------------------------
  // Enviar Contratos PDF via WhatsApp (SSA único e/ou ENEM por professor)
  // ---------------------------------------------------------------------------
  if (pathname === '/api/contracts/send' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const { recipientPhone, recipientName, studentName, contracts } = body;
    const cleanPhone = normalizeBrPhone(recipientPhone);
    if (cleanPhone.length < 12) {
      return sendJson(res, 400, { error: 'WhatsApp do responsável financeiro inválido ou não cadastrado.' });
    }
    if (!Array.isArray(contracts) || contracts.length === 0) {
      return sendJson(res, 400, { error: 'Nenhum contrato PDF disponível para envio.' });
    }

    const instanceName = await resolveClientWhatsAppInstance();
    if (!EVOLUTION_API_URL || !EVOLUTION_API_KEY || !instanceName) {
      return sendJson(res, 503, { error: 'Evolution API ou instância WhatsApp não configurada.' });
    }

    let sentCount = 0;
    for (const c of contracts) {
      const storagePath = String(c.storagePath || '').replace(/^\/+/, '');
      if (!storagePath) continue;

      const fileResp = await fetch(
        `${SUPABASE_URL}/storage/v1/object/adm-media/${storagePath.split('/').map(encodeURIComponent).join('/')}`,
        {
          headers: {
            apikey: SUPABASE_SERVICE_ROLE_KEY,
            Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
          },
        }
      );
      if (!fileResp.ok) {
        return sendJson(res, 502, { error: `Não foi possível ler o arquivo de contrato "${c.title}".` });
      }
      const arrayBuf = await fileResp.arrayBuffer();
      const base64Pdf = Buffer.from(arrayBuf).toString('base64');

      const caption = `Olá ${recipientName || 'responsável'}! Segue o contrato de *${c.title}* referente à matrícula de *${studentName || 'seu(sua) filho(a)'}* na HP Academy.`;
      const evoResp = await fetch(
        `${EVOLUTION_API_URL}/message/sendMedia/${encodeURIComponent(instanceName)}`,
        {
          method: 'POST',
          headers: { apikey: EVOLUTION_API_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            number: cleanPhone,
            mediatype: 'document',
            mimetype: 'application/pdf',
            caption,
            media: base64Pdf,
            fileName: c.fileName || `${c.title}.pdf`,
          }),
        }
      );
      if (!evoResp.ok) {
        const detail = await evoResp.text();
        return sendJson(res, 502, { error: `Falha ao enviar contrato "${c.title}": ${detail}` });
      }
      sentCount += 1;
    }

    return sendJson(res, 200, { ok: true, sentCount });
  }

  // ---------------------------------------------------------------------------
  // Notificar Responsáveis sobre Ausência na Ata de Aula
  // ---------------------------------------------------------------------------
  if (pathname === '/api/attendance/notify-absences' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const { className, sessionDate, recipients } = body;
    if (!Array.isArray(recipients) || recipients.length === 0) {
      return sendJson(res, 400, { error: 'Nenhum responsável selecionado para aviso.' });
    }

    const instanceName = await resolveClientWhatsAppInstance();
    if (!EVOLUTION_API_URL || !EVOLUTION_API_KEY || !instanceName) {
      return sendJson(res, 503, { error: 'Evolution API ou instância WhatsApp não configurada.' });
    }

    const formattedDate = sessionDate
      ? new Date(`${sessionDate}T12:00:00`).toLocaleDateString('pt-BR')
      : new Date().toLocaleDateString('pt-BR');

    let sentCount = 0;
    const errors = [];

    for (const r of recipients) {
      const cleanPhone = normalizeBrPhone(r.phone);
      if (cleanPhone.length < 12) {
        errors.push(`${r.studentName}: sem WhatsApp do responsável`);
        continue;
      }
      const text = `Olá ${r.guardianName || 'responsável'}, tudo bem? Passando para informar que o(a) aluno(a) *${r.studentName}* não compareceu à aula da turma *${className || 'HP Academy'}* hoje (${formattedDate}). Caso precise de qualquer apoio ou queira nos passar alguma informação, estamos à disposição! — Equipe HP Academy`;

      const evoResp = await fetch(
        `${EVOLUTION_API_URL}/message/sendText/${encodeURIComponent(instanceName)}`,
        {
          method: 'POST',
          headers: { apikey: EVOLUTION_API_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ number: cleanPhone, text }),
        }
      );
      if (evoResp.ok) {
        sentCount += 1;
      } else {
        errors.push(`${r.studentName}: falha no disparo`);
      }
    }

    return sendJson(res, 200, { ok: true, sentCount, errors });
  }

  if (pathname === '/api/settings/secrets' && req.method === 'GET') {
    const status = await getSecretsStatus();
    return sendJson(res, 200, status);
  }

  if (pathname === '/api/settings/secrets' && req.method === 'POST') {
    const body = await readJsonBody(req);
    if (typeof body.openrouter_api_key === 'string' && body.openrouter_api_key.trim()) {
      await upsertSecret('openrouter_api_key', body.openrouter_api_key.trim(), user.id);
    }
    if (typeof body.asaas_api_key === 'string' && body.asaas_api_key.trim()) {
      await upsertSecret('asaas_api_key', body.asaas_api_key.trim(), user.id);
    }
    const status = await getSecretsStatus();
    return sendJson(res, 200, { ok: true, ...status });
  }

  if (pathname === '/api/feedback/send' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const { message, authorName, targetPhone, instanceName } = body;
    if (!message || !targetPhone) {
      return sendJson(res, 400, { error: 'Mensagem e telefone de destino são obrigatórios.' });
    }
    const resolvedInstance = instanceName || (await resolveClientWhatsAppInstance());
    if (!EVOLUTION_API_URL || !EVOLUTION_API_KEY || !resolvedInstance) {
      return sendJson(res, 503, { error: 'Evolution API ou instância WhatsApp não configurada.' });
    }

    const text = `💡 *Ideia para o ADM — HP Academy*\n*Enviada por:* ${authorName || 'Equipe'}\n\n${message}`;
    const evoResp = await fetch(`${EVOLUTION_API_URL}/message/sendText/${encodeURIComponent(resolvedInstance)}`, {
      method: 'POST',
      headers: { apikey: EVOLUTION_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ number: targetPhone, text }),
    });

    if (!evoResp.ok) {
      const detail = await evoResp.text();
      return sendJson(res, 502, { error: `Falha ao enviar via Evolution API: ${detail}` });
    }
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/billing/send-whatsapp' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const { recipientPhone, message, qrDataUrl, pixCode, invoiceUrl } = body;

    if (!recipientPhone || !message) {
      return sendJson(res, 400, { error: 'Telefone do responsável e mensagem são obrigatórios.' });
    }

    const instanceName = await resolveClientWhatsAppInstance();
    if (!EVOLUTION_API_URL || !EVOLUTION_API_KEY || !instanceName) {
      return sendJson(res, 503, {
        error: 'Evolution API ou instância WhatsApp não configurada no servidor.',
      });
    }

    const cleanPhone = String(recipientPhone).replace(/\D/g, '');

    if (qrDataUrl && typeof qrDataUrl === 'string' && qrDataUrl.includes('base64,')) {
      const base64 = qrDataUrl.split('base64,')[1];
      const mediaResp = await fetch(
        `${EVOLUTION_API_URL}/message/sendMedia/${encodeURIComponent(instanceName)}`,
        {
          method: 'POST',
          headers: { apikey: EVOLUTION_API_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            number: cleanPhone,
            mediatype: 'image',
            mimetype: 'image/png',
            caption: message,
            media: base64,
            fileName: 'pix-hpacademy.png',
          }),
        }
      );
      if (!mediaResp.ok) {
        const detail = await mediaResp.text();
        return sendJson(res, 502, { error: `Erro ao enviar QR Code no WhatsApp: ${detail}` });
      }
    } else {
      const textBody = invoiceUrl ? `${message}\n\n🔗 Link da fatura: ${invoiceUrl}` : message;
      const textResp = await fetch(
        `${EVOLUTION_API_URL}/message/sendText/${encodeURIComponent(instanceName)}`,
        {
          method: 'POST',
          headers: { apikey: EVOLUTION_API_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ number: cleanPhone, text: textBody }),
        }
      );
      if (!textResp.ok) {
        const detail = await textResp.text();
        return sendJson(res, 502, { error: `Erro ao enviar mensagem no WhatsApp: ${detail}` });
      }
    }

    if (pixCode && typeof pixCode === 'string' && pixCode.trim()) {
      await fetch(`${EVOLUTION_API_URL}/message/sendText/${encodeURIComponent(instanceName)}`, {
        method: 'POST',
        headers: { apikey: EVOLUTION_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ number: cleanPhone, text: pixCode.trim() }),
      });
    }

    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/asaas/charge' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const { studentId, installmentId, billingType, amount, dueDate, description } = body;

    const asaasKey = await getSecretValue('asaas_api_key', process.env.ASAAS_API_KEY);
    if (!asaasKey) {
      return sendJson(res, 503, {
        error:
          'Chave API do Asaas não configurada. Adicione a chave em Configurações para emitir cobranças SSA pelo Asaas.',
      });
    }

    const cfgResp = await supabaseRest('adm', 'settings?id=eq.true&select=asaas_environment');
    const env = (cfgResp.ok ? (await cfgResp.json())?.[0]?.asaas_environment : 'sandbox') || 'sandbox';
    const asaasBase =
      env === 'production' ? 'https://api.asaas.com/v3' : 'https://sandbox.asaas.com/api/v3';

    const stuResp = await supabaseRest(
      'adm',
      `students?id=eq.${encodeURIComponent(studentId)}&select=*`
    );
    const student = stuResp.ok ? (await stuResp.json())?.[0] : null;
    if (!student) {
      return sendJson(res, 404, { error: 'Aluno não encontrado.' });
    }

    let customerId = student.asaas_customer_id;
    if (!customerId) {
      const custResp = await fetch(`${asaasBase}/customers`, {
        method: 'POST',
        headers: { access_token: asaasKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: student.guardian_name || student.full_name,
          cpfCnpj: (student.guardian_cpf || '').replace(/\D/g, '') || undefined,
          email: student.guardian_email || undefined,
          mobilePhone: (student.guardian_whatsapp || student.whatsapp || '').replace(/^55/, ''),
        }),
      });
      const custData = await custResp.json();
      if (!custResp.ok || !custData?.id) {
        return sendJson(res, 502, {
          error: custData?.errors?.[0]?.description || 'Erro ao cadastrar cliente no Asaas.',
        });
      }
      customerId = custData.id;
      await supabaseRest('adm', `students?id=eq.${encodeURIComponent(studentId)}`, {
        method: 'PATCH',
        body: { asaas_customer_id: customerId },
      });
    }

    const payResp = await fetch(`${asaasBase}/payments`, {
      method: 'POST',
      headers: { access_token: asaasKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer: customerId,
        billingType: billingType === 'BOLETO' ? 'BOLETO' : 'PIX',
        value: Number(amount),
        dueDate: dueDate || new Date().toISOString().slice(0, 10),
        description: description || 'Mensalidade HP Academy — SSA',
      }),
    });
    const payData = await payResp.json();
    if (!payResp.ok || !payData?.id) {
      return sendJson(res, 502, {
        error: payData?.errors?.[0]?.description || 'Erro ao gerar cobrança no Asaas.',
      });
    }

    let pixPayload = null;
    let qrDataUrl = null;
    if (billingType === 'PIX') {
      const qrResp = await fetch(`${asaasBase}/payments/${payData.id}/pixQrCode`, {
        headers: { access_token: asaasKey },
      });
      if (qrResp.ok) {
        const qrJson = await qrResp.json();
        pixPayload = qrJson.payload || null;
        if (qrJson.encodedImage) {
          qrDataUrl = `data:image/png;base64,${qrJson.encodedImage}`;
        }
      }
    }

    if (installmentId) {
      await supabaseRest('adm', `installments?id=eq.${encodeURIComponent(installmentId)}`, {
        method: 'PATCH',
        body: {
          asaas_payment_id: payData.id,
          asaas_invoice_url: payData.bankSlipUrl || payData.invoiceUrl || null,
          asaas_pix_payload: pixPayload,
        },
      });
    }

    return sendJson(res, 200, {
      ok: true,
      paymentId: payData.id,
      invoiceUrl: payData.bankSlipUrl || payData.invoiceUrl || null,
      pixPayload,
      qrDataUrl,
    });
  }

  return sendJson(res, 404, { error: 'Rota API não encontrada.' });
}

function serveStatic(req, res, pathname) {
  let filePath = path.join(DIST_DIR, pathname === '/' ? 'index.html' : pathname);
  if (!filePath.startsWith(DIST_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(DIST_DIR, 'index.html');
  }

  if (!fs.existsSync(filePath)) {
    res.writeHead(404);
    res.end('Build not found. Run npm run build first.');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url.pathname);
      return;
    }
    serveStatic(req, res, url.pathname);
  } catch (err) {
    console.error('[HP-ADM Server Error]', err);
    sendJson(res, 500, { error: err instanceof Error ? err.message : 'Erro interno do servidor.' });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[HP Academy ADM] Servidor rodando na porta ${PORT}`);
});
