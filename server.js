import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import nodemailer from 'nodemailer';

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
  const [openrouter, asaas, pagbank, smtp] = await Promise.all([
    getSecretValue('openrouter_api_key', process.env.OPENROUTER_API_KEY),
    getSecretValue('asaas_api_key', process.env.ASAAS_API_KEY),
    getSecretValue('pagbank_token', process.env.PAGBANK_TOKEN),
    getSecretValue('smtp_password', process.env.SMTP_PASSWORD),
  ]);
  return {
    openrouter_configured: Boolean(openrouter),
    asaas_configured: Boolean(asaas),
    pagbank_configured: Boolean(pagbank),
    smtp_configured: Boolean(smtp),
  };
}

async function getSmtpConfig(override = {}) {
  const cfgResp = await supabaseRest(
    'adm',
    'settings?id=eq.true&select=smtp_provider,smtp_host,smtp_port,smtp_secure,smtp_user,smtp_from_name'
  );
  const row = cfgResp.ok ? (await cfgResp.json())?.[0] : null;
  const savedPass = await getSecretValue('smtp_password', process.env.SMTP_PASSWORD);

  const host = String(override.smtp_host || row?.smtp_host || '').trim();
  const port = Number(override.smtp_port || row?.smtp_port || 465);
  const secure =
    typeof override.smtp_secure === 'boolean'
      ? override.smtp_secure
      : typeof row?.smtp_secure === 'boolean'
        ? row.smtp_secure
        : port === 465;
  const user = String(override.smtp_user || row?.smtp_user || '').trim();
  const pass = String(override.smtp_password || savedPass || '').trim();
  const fromName = String(override.smtp_from_name || row?.smtp_from_name || 'HP Academy').trim();

  return { host, port, secure, user, pass, fromName };
}

async function sendSmtpEmail({ to, subject, text, html, override }) {
  const cfg = await getSmtpConfig(override);
  if (!cfg.host || !cfg.user || !cfg.pass) {
    throw new Error(
      'E-mail SMTP não configurado. Preencha servidor, e-mail e senha em Configurações > E-mail (SMTP).'
    );
  }

  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: { user: cfg.user, pass: cfg.pass },
    connectionTimeout: 12000,
    greetingTimeout: 12000,
  });

  await transporter.sendMail({
    from: `"${cfg.fromName}" <${cfg.user}>`,
    replyTo: cfg.user,
    to,
    subject,
    text,
    html,
  });
}

function renderContractTemplate(template, vars) {
  let out = String(template || '');
  for (const [k, v] of Object.entries(vars)) {
    const re = new RegExp(`\\{\\{\\s*${k}\\s*\\}\\}`, 'gi');
    out = out.replace(re, String(v ?? ''));
  }
  return out;
}

function getClientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function buildContractInviteHtml({ recipientName, studentName, contractTitle, signUrl }) {
  return `
    <div style="font-family: Arial, Helvetica, sans-serif; max-width: 600px; margin: 0 auto; color: #0f1f38; border: 1px solid #d0d9e6; border-radius: 14px; overflow: hidden;">
      <div style="background: #012d63; padding: 22px 24px; color: #ffffff;">
        <h2 style="margin: 0; font-size: 18px; letter-spacing: 0.4px;">HP ACADEMY — Contrato Digital</h2>
        <p style="margin: 4px 0 0; font-size: 12px; opacity: 0.85;">${contractTitle}</p>
      </div>
      <div style="padding: 24px; line-height: 1.6; font-size: 14px;">
        <p style="margin-top: 0;">Olá <strong>${recipientName}</strong>,</p>
        <p>O contrato educacional do(a) aluno(a) <strong>${studentName}</strong> já está preenchido e pronto para leitura e assinatura eletrônica.</p>
        <p style="margin: 24px 0; text-align: center;">
          <a href="${signUrl}" style="display: inline-block; background: #eb5b29; color: #ffffff; text-decoration: none; font-weight: bold; padding: 13px 26px; border-radius: 10px; font-size: 14px;">
            Ler e Assinar Contrato
          </a>
        </p>
        <p style="font-size: 12px; color: #5a6577;">Caso o botão não abra, copie e cole este link no seu navegador:<br/>
          <a href="${signUrl}" style="color: #012d63; word-break: break-all;">${signUrl}</a>
        </p>
        <hr style="border: none; border-top: 1px solid #e5e9f0; margin: 20px 0;" />
        <p style="font-size: 11px; color: #8a94a6; margin: 0;">
          Em caso de dúvidas, basta responder diretamente a este e-mail. — Equipe HP Academy
        </p>
      </div>
    </div>
  `;
}

function buildContractSignedHtml({
  recipientName,
  studentName,
  contractTitle,
  signedAtBr,
  signerCpf,
  documentHash,
  viewUrl,
}) {
  return `
    <div style="font-family: Arial, Helvetica, sans-serif; max-width: 600px; margin: 0 auto; color: #0f1f38; border: 1px solid #d0d9e6; border-radius: 14px; overflow: hidden;">
      <div style="background: #059669; padding: 20px 24px; color: #ffffff;">
        <h2 style="margin: 0; font-size: 18px;">✅ Contrato Assinado com Sucesso</h2>
        <p style="margin: 4px 0 0; font-size: 12px; opacity: 0.9;">${contractTitle}</p>
      </div>
      <div style="padding: 24px; line-height: 1.6; font-size: 14px;">
        <p style="margin-top: 0;">Olá <strong>${recipientName}</strong>,</p>
        <p>Confirmamos o recebimento da sua assinatura eletrônica no contrato do(a) aluno(a) <strong>${studentName}</strong>.</p>
        <div style="background: #f6f7f9; border: 1px solid #d8e0ec; border-radius: 10px; padding: 14px; font-size: 12px; margin: 16px 0;">
          <p style="margin: 0 0 6px;"><strong>Data/Hora:</strong> ${signedAtBr}</p>
          <p style="margin: 0 0 6px;"><strong>CPF confirmado:</strong> ${signerCpf}</p>
          <p style="margin: 0; word-break: break-all;"><strong>Código de Autenticidade (SHA-256):</strong> ${documentHash}</p>
        </div>
        <p style="margin: 20px 0; text-align: center;">
          <a href="${viewUrl}" style="display: inline-block; background: #012d63; color: #ffffff; text-decoration: none; font-weight: bold; padding: 11px 22px; border-radius: 10px; font-size: 13px;">
            Visualizar / Baixar PDF Assinado
          </a>
        </p>
        <p style="font-size: 11px; color: #8a94a6; margin: 0;">Guarde este e-mail como comprovante. — Equipe HP Academy</p>
      </div>
    </div>
  `;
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
  const today = new Date().toISOString().slice(0, 10);

  // Usa o Ano Letivo Padrão configurado em Configurações (ex.: 2027) como referência principal
  const cfgYearResp = await supabaseRest('adm', 'settings?id=eq.true&select=default_academic_year&limit=1');
  const cfgYearRow = cfgYearResp.ok ? (await cfgYearResp.json())?.[0] : null;
  const year = Number(cfgYearRow?.default_academic_year) || new Date().getFullYear();

  const [stuRes, teaRes, subRes, crsRes, clsRes, enrRes, instRes, evRes, ctrRes] = await Promise.all([
    supabaseRest(
      'adm',
      'students?select=id,registration_number,full_name,whatsapp,guardian_name,guardian_whatsapp,active,received_handout,pedagogical_level&order=full_name&limit=400'
    ),
    supabaseRest('adm', 'teachers?select=id,full_name,monthly_rent,is_partner_owner,active&limit=100'),
    supabaseRest('adm', 'subjects?select=id,code,name&active=eq.true&order=position.asc'),
    supabaseRest('adm', 'courses?select=id,subject_id,modality,active&limit=300'),
    supabaseRest('adm', 'classes?select=id,course_id,code,name,teacher_id,active&limit=300'),
    supabaseRest(
      'adm',
      `enrollments?select=id,student_id,course_id,class_id,teacher_id,modality,net_monthly_fee,discount_pct,status&academic_year=eq.${year}&status=eq.active&limit=1000`
    ),
    supabaseRest(
      'adm',
      `installments?select=id,student_id,billing_scope,reference_month,due_date,net_amount,status&academic_year=eq.${year}&status=in.(pending,overdue)&order=due_date&limit=500`
    ),
    supabaseRest(
      'adm',
      `calendar_events?select=id,title,student_id,teacher_id,event_date,start_time,end_time,status&event_date=gte.${today}&status=eq.scheduled&order=event_date&limit=80`
    ),
    supabaseRest(
      'adm',
      `student_contracts?select=id,student_id,title,scope,status,sent_at,viewed_at,signed_at,signer_name&academic_year=eq.${year}&status=neq.cancelled&order=created_at.desc&limit=600`
    ),
  ]);

  const rawStudents = stuRes.ok ? await stuRes.json() : [];
  const teachers = teaRes.ok ? await teaRes.json() : [];
  const subjects = subRes.ok ? await subRes.json() : [];
  const courses = crsRes.ok ? await crsRes.json() : [];
  const classes = clsRes.ok ? await clsRes.json() : [];
  const rawEnrollments = enrRes.ok ? await enrRes.json() : [];
  const pendingInstallments = instRes.ok ? await instRes.json() : [];
  const upcomingEvents = evRes.ok ? await evRes.json() : [];
  const studentContracts = ctrRes.ok ? await ctrRes.json() : [];

  const studentMap = new Map(rawStudents.map((s) => [s.id, s]));
  const activeStudentIds = new Set(rawStudents.filter((s) => s.active).map((s) => s.id));
  const teacherMap = new Map(teachers.map((t) => [t.id, t]));
  const subjectMap = new Map(subjects.map((s) => [s.id, s]));
  const courseMap = new Map(courses.map((c) => [c.id, c]));
  const classMap = new Map(classes.map((c) => [c.id, c]));

  // Matrículas ativas no ano letivo pertencentes estritamente a alunos ativos (já resolvidas com nomes legíveis)
  const enrollments = rawEnrollments
    .filter((e) => activeStudentIds.has(e.student_id))
    .map((e) => {
      const stu = studentMap.get(e.student_id);
      const crs = courseMap.get(e.course_id);
      const sub = crs ? subjectMap.get(crs.subject_id) : null;
      const cls = e.class_id ? classMap.get(e.class_id) : null;
      const tea = teacherMap.get(e.teacher_id || cls?.teacher_id || '');
      return {
        ...e,
        student_name: stu?.full_name || 'Aluno',
        subject_code: sub?.code || null,
        subject_name: sub?.name || null,
        class_code: cls?.code || null,
        teacher_name: tea?.full_name || null,
      };
    });

  // Resumo pré-calculado exato pelo servidor (elimina erros de contagem da IA)
  const enrolledStudentIds = new Set();
  const enemStudentIds = new Set();
  const ssaStudentIds = new Set();
  const subjectAgg = new Map();
  const classAgg = new Map();

  for (const sub of subjects) {
    subjectAgg.set(sub.id, {
      code: sub.code,
      name: sub.name,
      studentIds: new Set(),
      studentNames: new Set(),
      enrollmentsCount: 0,
    });
  }

  for (const e of enrollments) {
    enrolledStudentIds.add(e.student_id);
    if (e.modality === 'ENEM') enemStudentIds.add(e.student_id);
    if (String(e.modality || '').startsWith('SSA')) ssaStudentIds.add(e.student_id);

    const crs = courseMap.get(e.course_id);
    if (crs && subjectAgg.has(crs.subject_id)) {
      const agg = subjectAgg.get(crs.subject_id);
      agg.studentIds.add(e.student_id);
      agg.studentNames.add(e.student_name);
      agg.enrollmentsCount += 1;
    }

    if (e.class_id && e.class_code) {
      const cAgg = classAgg.get(e.class_id) || {
        code: e.class_code,
        subjectName: e.subject_name || '',
        modality: e.modality,
        teacherName: e.teacher_name || '',
        studentsCount: 0,
      };
      cAgg.studentsCount += 1;
      classAgg.set(e.class_id, cAgg);
    }
  }

  const summary = {
    academicYear: year,
    totalActiveStudents: activeStudentIds.size,
    totalInactiveStudents: rawStudents.length - activeStudentIds.size,
    enrolledActiveStudents: enrolledStudentIds.size,
    enemActiveStudents: enemStudentIds.size,
    ssaActiveStudents: ssaStudentIds.size,
    totalActiveEnrollments: enrollments.length,
    bySubject: Array.from(subjectAgg.values()).map((a) => ({
      code: a.code,
      name: a.name,
      studentsCount: a.studentIds.size,
      enrollmentsCount: a.enrollmentsCount,
      students: Array.from(a.studentNames).sort(),
    })),
    byClass: Array.from(classAgg.values()).sort((a, b) => a.code.localeCompare(b.code)),
  };

  const contractsByStudent = new Map();
  for (const c of studentContracts) {
    const arr = contractsByStudent.get(c.student_id) || [];
    arr.push(c);
    contractsByStudent.set(c.student_id, arr);
  }

  const students = rawStudents.map((s) => {
    const list = contractsByStudent.get(s.id) || [];
    const signedCount = list.filter((c) => c.status === 'signed').length;
    const pendingCount = list.filter((c) => c.status === 'pending' || c.status === 'viewed').length;
    const contract_status =
      list.length === 0
        ? 'none'
        : pendingCount === 0 && signedCount > 0
          ? 'signed'
          : 'pending';
    return {
      ...s,
      contract_status,
      contracts_signed_count: signedCount,
      contracts_pending_count: pendingCount,
    };
  });

  return {
    today,
    academicYear: year,
    summary,
    students,
    teachers,
    subjects,
    enrollments,
    pendingInstallments,
    upcomingEvents,
    studentContracts,
  };
}

async function runOpenRouterAssistant({
  userMessage,
  history = [],
  rollingSummary = '',
  attachmentDataUrl,
  context,
}) {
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
Sobre números de alunos, matérias, turmas e matrículas: SEMPRE consulte primeiro CONTEXTO_BD.summary (números exatos pré-calculados para o Ano Letivo vigente CONTEXTO_BD.academicYear considerando apenas alunos ativos). Diferencie claramente "alunos ativos cadastrados" (totalActiveStudents), "alunos matriculados em pelo menos 1 disciplina" (enrolledActiveStudents) e "total de matrículas/disciplinas contratadas" (totalActiveEnrollments). Para perguntas por matéria (ex.: Química, Matemática, Biologia, Física), use CONTEXTO_BD.summary.bySubject; para turmas (ex.: QUI-1), use CONTEXTO_BD.summary.byClass. Se perguntarem especificamente sobre inativos, consulte CONTEXTO_BD.students onde active === false.
Sobre contratos digitais: cada aluno em CONTEXTO_BD.students possui contract_status ("none" = nenhum contrato enviado, "pending" = enviado/visualizado mas ainda não assinado, "signed" = todos os contratos enviados estão assinados), além dos detalhes em CONTEXTO_BD.studentContracts. Quando perguntarem quem ainda não tem contrato assinado, liste os alunos ativos com contract_status "none" ou "pending" diferenciando claramente quem ainda não recebeu de quem já recebeu e aguarda assinatura.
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

${rollingSummary ? `\nRESUMO DO CONTEXTO ANTERIOR DESTA CONVERSA:\n${rollingSummary}\n` : ''}
CONTEXTO_BD:
${JSON.stringify(context)}`;

  const messages = [
    { role: 'system', content: systemPrompt },
    ...history.slice(-12).map((m) => ({ role: m.role, content: m.content })),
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

function applySchedulingCors(req, res) {
  const origin = String(req.headers.origin || '');
  const allowed =
    origin === 'https://hpacademy.com.br' ||
    origin === 'https://www.hpacademy.com.br' ||
    origin === 'https://adm.hpacademy.com.br' ||
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
  if (allowed) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function getRecifeNowParts() {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  const dateIso = `${parts.year}-${parts.month}-${parts.day}`;
  const hh = Number.parseInt(parts.hour || '0', 10) % 24;
  const mm = Number.parseInt(parts.minute || '0', 10);
  return { dateIso, minutesNow: hh * 60 + mm };
}

function addDaysIso(isoDate, delta) {
  const [y, m, d] = isoDate.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + delta, 12, 0, 0));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return { iso: `${yy}-${mm}-${dd}`, dow: dt.getUTCDay() };
}

function parseHhmmToMins(str) {
  const [h, m] = String(str || '00:00').split(':').map((n) => Number.parseInt(n, 10) || 0);
  return h * 60 + m;
}

function minsToHhmm(mins) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function rangesOverlap(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

const WEEKDAY_SHORT_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MONTH_SHORT_PT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

async function computePublicSchedulingData() {
  const cfgResp = await supabaseRest('adm', 'scheduling_settings?id=eq.true&select=*&limit=1');
  const settings = cfgResp.ok ? (await cfgResp.json())?.[0] : null;
  if (!settings || settings.active === false) {
    return { active: false, settings: null, days: [] };
  }

  const duration = Math.max(15, Number(settings.duration_minutes) || 45);
  const buffer = Math.max(0, Number(settings.buffer_minutes) || 15);
  const minNoticeMins = Math.max(0, Number(settings.min_notice_hours) || 2) * 60;
  const maxDaysAhead = Math.min(60, Math.max(1, Number(settings.max_days_ahead) || 10));
  const weekly = settings.weekly_schedule || {};

  const { dateIso: todayIso, minutesNow } = getRecifeNowParts();
  const endRange = addDaysIso(todayIso, maxDaysAhead).iso;

  const [blocksResp, eventsResp] = await Promise.all([
    supabaseRest(
      'adm',
      `scheduling_blocks?block_date=gte.${todayIso}&block_date=lte.${endRange}&select=*`
    ),
    supabaseRest(
      'adm',
      `calendar_events?event_date=gte.${todayIso}&event_date=lte.${endRange}&status=neq.cancelled&select=id,event_type,teacher_id,event_date,start_time,end_time`
    ),
  ]);

  const blocks = blocksResp.ok ? await blocksResp.json() : [];
  const events = eventsResp.ok ? await eventsResp.json() : [];

  // Opcional: só cruza com grade de aulas se a chavinha block_during_classes estiver ligada
  let classSchedulesByDow = new Map();
  if (settings.block_during_classes && settings.teacher_id) {
    const clsResp = await supabaseRest(
      'adm',
      `classes?teacher_id=eq.${encodeURIComponent(settings.teacher_id)}&active=eq.true&select=id`
    );
    const teacherClasses = clsResp.ok ? await clsResp.json() : [];
    if (teacherClasses.length > 0) {
      const ids = teacherClasses.map((c) => c.id).join(',');
      const schResp = await supabaseRest(
        'adm',
        `class_schedules?class_id=in.(${ids})&select=weekday,start_time,end_time`
      );
      const schRows = schResp.ok ? await schResp.json() : [];
      for (const r of schRows) {
        const arr = classSchedulesByDow.get(Number(r.weekday)) || [];
        arr.push({
          start: parseHhmmToMins(r.start_time),
          end: parseHhmmToMins(r.end_time),
        });
        classSchedulesByDow.set(Number(r.weekday), arr);
      }
    }
  }

  const days = [];
  const step = duration + buffer;

  for (let offset = 0; offset <= maxDaysAhead; offset++) {
    const { iso, dow } = addDaysIso(todayIso, offset);
    const rule = weekly[String(dow)];
    if (!rule || !rule.enabled) continue;

    // Suporta múltiplos turnos no mesmo dia (periods: [{ start, end }, ...]) com retrocompatibilidade
    const rawPeriods =
      Array.isArray(rule.periods) && rule.periods.length > 0
        ? rule.periods
        : [{ start: rule.start || '14:00', end: rule.end || '18:00' }];

    const validPeriods = rawPeriods
      .map((p) => ({
        startMins: parseHhmmToMins(p.start || '14:00'),
        endMins: parseHhmmToMins(p.end || '18:00'),
      }))
      .filter((p) => p.endMins > p.startMins)
      .sort((a, b) => a.startMins - b.startMins);

    if (validPeriods.length === 0) continue;

    const dayBlocks = blocks.filter((b) => String(b.block_date).slice(0, 10) === iso);
    const isAllDayBlocked = dayBlocks.some((b) => b.all_day);

    const dayEvents = events.filter((ev) => {
      if (String(ev.event_date).slice(0, 10) !== iso) return false;
      if (ev.event_type === 'atendimento' || ev.event_type === 'reuniao' || ev.event_type === 'block') {
        return true;
      }
      if (settings.teacher_id && ev.teacher_id === settings.teacher_id) return true;
      return false;
    });

    const dayClasses = classSchedulesByDow.get(dow) || [];

    const slots = [];
    const seenTimes = new Set();

    for (const period of validPeriods) {
      for (let cursor = period.startMins; cursor + duration <= period.endMins; cursor += step) {
        const slotTime = minsToHhmm(cursor);
        if (seenTimes.has(slotTime)) continue;
        seenTimes.add(slotTime);

        const slotEnd = cursor + duration;
        // Para hoje, omite horários que já passaram completamente
        if (iso === todayIso && cursor <= minutesNow) {
          continue;
        }

        let occupied = false;
        if (isAllDayBlocked) {
          occupied = true;
        } else if (iso === todayIso && cursor < minutesNow + minNoticeMins) {
          occupied = true;
        } else if (
          dayBlocks.some((b) => {
            if (b.all_day) return true;
            const bStart = parseHhmmToMins(b.start_time || '00:00');
            const bEnd = parseHhmmToMins(b.end_time || '23:59');
            return rangesOverlap(cursor, slotEnd, bStart, bEnd);
          })
        ) {
          occupied = true;
        } else if (
          dayEvents.some((ev) => {
            const evStart = parseHhmmToMins(ev.start_time);
            const evEnd = parseHhmmToMins(ev.end_time);
            return rangesOverlap(cursor, slotEnd, evStart, evEnd);
          })
        ) {
          occupied = true;
        } else if (
          dayClasses.some((cl) => rangesOverlap(cursor, slotEnd, cl.start, cl.end))
        ) {
          occupied = true;
        }

        slots.push({
          time: slotTime,
          endTime: minsToHhmm(slotEnd),
          status: occupied ? 'occupied' : 'available',
        });
      }
    }

    if (slots.length > 0) {
      const [, mmStr, ddStr] = iso.split('-');
      const availableCount = slots.filter((s) => s.status === 'available').length;
      days.push({
        date: iso,
        weekday: WEEKDAY_SHORT_PT[dow],
        dayLabel: `${ddStr}/${mmStr}`,
        monthLabel: MONTH_SHORT_PT[Number.parseInt(mmStr, 10) - 1] || '',
        availableCount,
        slots,
      });
    }
  }

  return {
    active: true,
    settings,
    days,
  };
}

async function resolveCrmStageId(kind) {
  const stagesResp = await supabaseRest('crm', 'stages?select=id,slug,name,position&order=position.asc');
  const stages = stagesResp.ok ? await stagesResp.json() : [];
  if (stages.length === 0) return null;

  if (kind === 'visit') {
    const visitStage = stages.find((st) => {
      const s = `${st.slug || ''} ${st.name || ''}`.toLowerCase();
      return s.includes('visita') || s.includes('agendad') || s.includes('reuni');
    });
    return visitStage?.id || stages[1]?.id || stages[0].id;
  }

  const newStage = stages.find((st) => {
    const s = `${st.slug || ''} ${st.name || ''}`.toLowerCase();
    return s.includes('novo') || s.includes('new') || s.includes('entrada') || s.includes('lead');
  });
  return newStage?.id || stages[0].id;
}

async function upsertCrmSchedulingLead({ leadId, name, phone, interest, stageKind, extraNote }) {
  const cleanPhone = normalizeBrPhone(phone);
  const stageId = await resolveCrmStageId(stageKind);
  if (!stageId) return leadId || null;

  // 1. Se já temos leadId ou encontramos pelo telefone, atualiza estágio/notas
  let targetId = leadId || null;
  if (!targetId && cleanPhone.length >= 12) {
    const existingResp = await supabaseRest(
      'crm',
      `leads?phone=eq.${encodeURIComponent(cleanPhone)}&select=id,notes&order=created_at.desc&limit=1`
    );
    const existing = existingResp.ok ? (await existingResp.json())?.[0] : null;
    if (existing?.id) targetId = existing.id;
  }

  const noteLine = [interest ? `Interesse: ${interest}` : '', extraNote || '']
    .filter(Boolean)
    .join(' · ');

  if (targetId) {
    const patchBody = {
      stage_id: stageId,
      last_activity_at: new Date().toISOString(),
    };
    if (name) patchBody.name = name;
    if (noteLine) patchBody.notes = noteLine;
    await supabaseRest('crm', `leads?id=eq.${encodeURIComponent(targetId)}`, {
      method: 'PATCH',
      body: patchBody,
    });
    return targetId;
  }

  const insResp = await supabaseRest('crm', 'leads', {
    method: 'POST',
    prefer: 'return=representation',
    body: [
      {
        name,
        phone: cleanPhone || String(phone || '').replace(/\D/g, ''),
        stage_id: stageId,
        source: 'LP Agendar',
        enrollment_status: 'pendente',
        notes: noteLine || null,
        last_activity_at: new Date().toISOString(),
      },
    ],
  });
  const created = insResp.ok ? (await insResp.json())?.[0] : null;
  return created?.id || null;
}

async function handleApi(req, res, pathname) {
  // CORS preflight e rotas públicas de Agendamento de Visitas (/api/public/scheduling/*)
  if (pathname.startsWith('/api/public/scheduling/')) {
    applySchedulingCors(req, res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (pathname === '/api/public/scheduling/slots' && req.method === 'GET') {
      const result = await computePublicSchedulingData();
      return sendJson(res, 200, {
        ok: true,
        active: result.active,
        durationMinutes: result.settings?.duration_minutes || 45,
        locationAddress: result.settings?.location_address || 'HP Academy — Recife/PE',
        mapsUrl: result.settings?.maps_url || '',
        days: result.days,
      });
    }

    if (pathname === '/api/public/scheduling/lead' && req.method === 'POST') {
      const body = await readJsonBody(req);
      if (body.website) {
        // Honeypot anti-bot
        return sendJson(res, 200, { ok: true, leadId: null });
      }
      const name = String(body.name || '').trim();
      const phone = String(body.phone || '').trim();
      const interest = String(body.interest || '').trim();
      const cleanDigits = phone.replace(/\D/g, '');
      if (!name || cleanDigits.length < 10) {
        return sendJson(res, 400, { error: 'Informe seu nome completo e WhatsApp com DDD.' });
      }
      const leadId = await upsertCrmSchedulingLead({
        name,
        phone,
        interest,
        stageKind: 'new',
        extraNote: 'Preencheu etapa 1 da LP /agendar',
      });
      return sendJson(res, 200, { ok: true, leadId });
    }

    if (pathname === '/api/public/scheduling/book' && req.method === 'POST') {
      const body = await readJsonBody(req);
      if (body.website) {
        return sendJson(res, 200, { ok: true });
      }
      const date = String(body.date || '').trim();
      const time = String(body.time || '').trim();
      const name = String(body.name || '').trim();
      const phone = String(body.phone || '').trim();
      const interest = String(body.interest || '').trim();
      const incomingLeadId = body.leadId ? String(body.leadId).trim() : null;

      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time) || !name) {
        return sendJson(res, 400, { error: 'Dados do agendamento incompletos.' });
      }

      // Revalida disponibilidade em tempo real no servidor (anti double-booking)
      const calc = await computePublicSchedulingData();
      if (!calc.active || !calc.settings) {
        return sendJson(res, 503, { error: 'Agenda temporariamente indisponível.' });
      }
      const dayObj = calc.days.find((d) => d.date === date);
      const slotObj = dayObj?.slots.find((s) => s.time === time);
      if (!slotObj || slotObj.status !== 'available') {
        return sendJson(res, 409, {
          error: 'Este horário acabou de ser reservado. Escolha outro horário disponível.',
        });
      }

      const dateBr = `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;

      // 1. Move (ou cria) o lead no CRM para "Visita Agendada"
      const leadId = await upsertCrmSchedulingLead({
        leadId: incomingLeadId,
        name,
        phone,
        interest,
        stageKind: 'visit',
        extraNote: `Visita presencial agendada com Paulo Wendel para ${dateBr} às ${time}`,
      });

      // 2. Grava no Calendário do ADM (categoria Atendimento de Vendas)
      const cleanPhone = normalizeBrPhone(phone);
      const evResp = await supabaseRest('adm', 'calendar_events', {
        method: 'POST',
        prefer: 'return=representation',
        body: [
          {
            event_type: 'atendimento',
            title: `Atendimento — ${name}`,
            teacher_id: calc.settings.teacher_id || null,
            event_date: date,
            start_time: `${slotObj.time}:00`,
            end_time: `${slotObj.endTime}:00`,
            status: 'scheduled',
            lead_id: leadId || null,
            lead_name: name,
            lead_whatsapp: cleanPhone || phone,
            lead_interest: interest || null,
            notes: [
              `WhatsApp: ${phone}`,
              interest ? `Interesse: ${interest}` : '',
              'Agendado via LP /agendar (Presencial com Paulo Wendel)',
            ]
              .filter(Boolean)
              .join('\n'),
          },
        ],
      });
      if (!evResp.ok) {
        const errText = await evResp.text().catch(() => '');
        console.error('[Public Scheduling Book DB Error]', evResp.status, errText);
        return sendJson(res, 500, { error: 'Não foi possível confirmar o agendamento. Tente novamente.' });
      }
      const createdEvent = (await evResp.json())?.[0] || null;

      // 3. Dispara notificações no WhatsApp (best-effort)
      const instanceName = await resolveClientWhatsAppInstance();
      if (EVOLUTION_API_URL && EVOLUTION_API_KEY && instanceName) {
        const addressLine = calc.settings.location_address
          ? `📍 *Local:* ${calc.settings.location_address}`
          : '';
        const mapsLine = calc.settings.maps_url ? `🗺️ *Como chegar:* ${calc.settings.maps_url}` : '';

        // 3a. Confirmação para o lead
        if (cleanPhone.length >= 12) {
          const leadMsg = [
            `Olá, *${name}*! Tudo bem?`,
            '',
            `Sua visita presencial com o *Prof. Paulo Wendel* no *HP Academy* está confirmada! ✅`,
            '',
            `📅 *Data:* ${dateBr} (${dayObj.weekday})`,
            `⏰ *Horário:* ${slotObj.time}`,
            addressLine,
            mapsLine,
            '',
            'Qualquer imprevisto, basta responder esta mensagem. Te esperamos lá! — *Equipe HP Academy*',
          ]
            .filter(Boolean)
            .join('\n');

          fetch(`${EVOLUTION_API_URL}/message/sendText/${encodeURIComponent(instanceName)}`, {
            method: 'POST',
            headers: { apikey: EVOLUTION_API_KEY, 'Content-Type': 'application/json' },
            body: JSON.stringify({ number: cleanPhone, text: leadMsg }),
          }).catch(() => {});
        }

        // 3b. Aviso imediato para Wendel / secretaria
        const notifyPhone = normalizeBrPhone(calc.settings.notify_whatsapp || '');
        if (notifyPhone.length >= 12) {
          const teamMsg = [
            `📅 *Nova Visita Agendada (LP /agendar)*`,
            '',
            `👤 *Lead:* ${name}`,
            `📱 *WhatsApp:* ${phone}`,
            interest ? `🎯 *Interesse:* ${interest}` : '',
            `📆 *Data/Hora:* ${dateBr} (${dayObj.weekday}) às ${slotObj.time}`,
            '',
            'Já registrado no Calendário do ADM e movido para *Visita Agendada* no CRM.',
          ]
            .filter(Boolean)
            .join('\n');

          fetch(`${EVOLUTION_API_URL}/message/sendText/${encodeURIComponent(instanceName)}`, {
            method: 'POST',
            headers: { apikey: EVOLUTION_API_KEY, 'Content-Type': 'application/json' },
            body: JSON.stringify({ number: notifyPhone, text: teamMsg }),
          }).catch(() => {});
        }
      }

      return sendJson(res, 200, {
        ok: true,
        eventId: createdEvent?.id || null,
        leadId,
        booking: {
          date,
          dateBr,
          weekday: dayObj.weekday,
          time: slotObj.time,
          endTime: slotObj.endTime,
          locationAddress: calc.settings.location_address || 'HP Academy — Recife/PE',
          mapsUrl: calc.settings.maps_url || '',
        },
      });
    }
  }

  if (pathname === '/api/health' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, service: 'hp-academy-adm' });
  }

  // Webhooks públicos & Rotas públicas de Reserva de Vaga Remota
  if (pathname === '/api/asaas/webhook' && req.method === 'POST') {
    return handleAsaasWebhook(req, res);
  }
  if (pathname === '/api/webhooks/pagbank' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const refId = body?.reference_id || body?.id || null;
    const charges = Array.isArray(body?.charges) ? body.charges : [];
    const isPaid =
      body?.status === 'PAID' ||
      charges.some((c) => c?.status === 'PAID' || c?.status === 'AUTHORIZED');

    if (refId && isPaid) {
      await supabaseRest(
        'adm',
        `installments?gateway_payment_id=eq.${encodeURIComponent(String(refId))}`,
        {
          method: 'PATCH',
          body: {
            status: 'paid',
            paid_at: new Date().toISOString(),
            paid_via: 'pagbank_webhook',
          },
        }
      );
    }
    return sendJson(res, 200, { received: true });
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

  // Rotas públicas de Assinatura Eletrônica de Contrato — Envelope Único (/contrato/:token)
  async function loadContractsByAnyToken(token) {
    // 1. Tenta buscar pelo envelope_token (pacote completo)
    const envResp = await supabaseRest(
      'adm',
      `student_contracts?envelope_token=eq.${encodeURIComponent(token)}&status=neq.cancelled&select=*&order=created_at.asc`
    );
    const envRows = envResp.ok ? await envResp.json() : [];
    if (envRows.length > 0) return envRows;

    // 2. Fallback: token individual de um contrato específico (ex.: PDF individual de um professor)
    const oneResp = await supabaseRest(
      'adm',
      `student_contracts?token=eq.${encodeURIComponent(token)}&select=*&limit=1`
    );
    return oneResp.ok ? await oneResp.json() : [];
  }

  if (pathname.startsWith('/api/public/contract/') && req.method === 'GET') {
    const token = decodeURIComponent(pathname.slice('/api/public/contract/'.length).split('/')[0] || '');
    if (!token) return sendJson(res, 400, { error: 'Token inválido.' });

    const contracts = await loadContractsByAnyToken(token);
    if (contracts.length === 0) {
      return sendJson(res, 404, { error: 'Contrato não encontrado ou link expirado.' });
    }

    // Marca como visualizado todos os contratos pendentes do envelope na primeira abertura
    const nowIso = new Date().toISOString();
    for (const c of contracts) {
      if (c.status === 'pending') {
        await supabaseRest('adm', `student_contracts?id=eq.${encodeURIComponent(c.id)}`, {
          method: 'PATCH',
          body: { status: 'viewed', viewed_at: nowIso },
        });
        c.status = 'viewed';
        c.viewed_at = nowIso;
      }
    }

    return sendJson(res, 200, { contracts, contract: contracts[0] });
  }

  if (pathname.startsWith('/api/public/contract/') && pathname.endsWith('/sign') && req.method === 'POST') {
    const token = decodeURIComponent(
      pathname.slice('/api/public/contract/'.length, -'/sign'.length).replace(/\/+$/, '')
    );
    if (!token) return sendJson(res, 400, { error: 'Token inválido.' });

    const body = await readJsonBody(req);
    const signerName = String(body.signerName || '').trim();
    const signerCpfRaw = String(body.signerCpf || '').replace(/\D/g, '');
    const accepted = Boolean(body.accepted);

    if (!accepted || !signerName || signerCpfRaw.length !== 11) {
      return sendJson(res, 400, {
        error: 'Marque o aceite, informe seu nome completo e um CPF válido com 11 dígitos.',
      });
    }

    const contracts = await loadContractsByAnyToken(token);
    if (contracts.length === 0) return sendJson(res, 404, { error: 'Contrato não encontrado.' });

    const alreadyAllSigned = contracts.every((c) => c.status === 'signed');
    if (alreadyAllSigned) {
      return sendJson(res, 200, { ok: true, alreadySigned: true, contracts, contract: contracts[0] });
    }

    const expectedCpf = String(contracts[0].recipient_cpf || '').replace(/\D/g, '');
    if (expectedCpf.length === 11 && expectedCpf !== signerCpfRaw) {
      return sendJson(res, 400, {
        error: 'O CPF informado não confere com o CPF do responsável cadastrado na matrícula.',
      });
    }

    const signedAt = new Date().toISOString();
    const signerIp = getClientIp(req);
    const signerUserAgent = String(req.headers['user-agent'] || '').slice(0, 300);
    const formattedCpf = `${signerCpfRaw.slice(0, 3)}.${signerCpfRaw.slice(3, 6)}.${signerCpfRaw.slice(6, 9)}-${signerCpfRaw.slice(9)}`;

    const updatedContracts = [];
    for (const c of contracts) {
      if (c.status === 'signed') {
        updatedContracts.push(c);
        continue;
      }
      const patchResp = await supabaseRest(
        'adm',
        `student_contracts?id=eq.${encodeURIComponent(c.id)}`,
        {
          method: 'PATCH',
          prefer: 'return=representation',
          body: {
            status: 'signed',
            signed_at: signedAt,
            signer_name: signerName,
            signer_cpf: formattedCpf,
            signer_ip: signerIp,
            signer_user_agent: signerUserAgent,
          },
        }
      );
      const upd = patchResp.ok ? (await patchResp.json())?.[0] : null;
      updatedContracts.push(
        upd || {
          ...c,
          status: 'signed',
          signed_at: signedAt,
          signer_name: signerName,
          signer_cpf: formattedCpf,
          signer_ip: signerIp,
        }
      );
    }

    // Dispara 1 único e-mail de confirmação listando todos os contratos assinados (best-effort)
    const recipientEmail = contracts[0].recipient_email;
    if (recipientEmail) {
      try {
        const origin = req.headers.origin || 'https://adm.hpacademy.com.br';
        const viewUrl = `${origin}/contrato/${encodeURIComponent(token)}`;
        const signedAtBr = new Date(signedAt).toLocaleString('pt-BR', {
          timeZone: 'America/Sao_Paulo',
        });
        const summaryTitle =
          updatedContracts.length === 1
            ? updatedContracts[0].title
            : `${updatedContracts.length} Contratos (${updatedContracts.map((c) => c.title).join(' · ')})`;
        const combinedHash = updatedContracts
          .map((c) => `${c.title}: ${c.document_hash}`)
          .join(' | ');

        await sendSmtpEmail({
          to: recipientEmail,
          subject: `✅ Comprovante de Assinatura — HP Academy (${updatedContracts.length} contrato${updatedContracts.length > 1 ? 's' : ''})`,
          text: `Confirmamos sua assinatura eletrônica em ${summaryTitle} (${signedAtBr}). Acesse seus PDFs assinados em: ${viewUrl}`,
          html: buildContractSignedHtml({
            recipientName: signerName,
            studentName: contracts[0].recipient_name || '',
            contractTitle: summaryTitle,
            signedAtBr,
            signerCpf: formattedCpf,
            documentHash: combinedHash,
            viewUrl,
          }),
        });
      } catch (mailErr) {
        console.error('[Contract Signed Confirmation Email Error]', mailErr);
      }
    }

    return sendJson(res, 200, {
      ok: true,
      contracts: updatedContracts,
      contract: updatedContracts[0],
    });
  }

  // Rotas autenticadas (JWT Supabase)
  const user = await verifyUserToken(req);
  if (!user) {
    return sendJson(res, 401, { error: 'Sessão inválida ou não autenticada.' });
  }

  // ---------------------------------------------------------------------------
  // Assistente Conversacional IA (OpenRouter + Memória Persistente)
  // ---------------------------------------------------------------------------
  async function getOrCreateAiConversation(userId, source = 'web', forceNew = false) {
    if (!forceNew) {
      const existingResp = await supabaseRest(
        'adm',
        `ai_conversations?user_id=eq.${encodeURIComponent(userId)}&source=eq.${encodeURIComponent(source)}&order=last_message_at.desc&limit=1`
      );
      const existing = existingResp.ok ? (await existingResp.json())?.[0] : null;
      if (existing) return existing;
    }
    const createResp = await supabaseRest('adm', 'ai_conversations', {
      method: 'POST',
      prefer: 'return=representation',
      body: [
        {
          user_id: userId,
          title: 'Conversa ADM',
          source,
          rolling_summary: '',
          last_message_at: new Date().toISOString(),
        },
      ],
    });
    return createResp.ok ? (await createResp.json())?.[0] : null;
  }

  async function maybeSummarizeConversationBg(conv) {
    try {
      if (!conv?.id) return;
      const msgResp = await supabaseRest(
        'adm',
        `ai_messages?conversation_id=eq.${encodeURIComponent(conv.id)}&select=id,role,content,created_at&order=created_at.desc&limit=24`
      );
      const recentDesc = msgResp.ok ? await msgResp.json() : [];
      if (recentDesc.length < 18) return;

      const apiKey = await getSecretValue('openrouter_api_key', process.env.OPENROUTER_API_KEY);
      if (!apiKey) return;
      const cfgResp = await supabaseRest('adm', 'settings?id=eq.true&select=openrouter_model');
      const model = (cfgResp.ok ? (await cfgResp.json())?.[0]?.openrouter_model : null) || 'google/gemini-2.5-flash';

      const olderSlice = recentDesc.slice(12).reverse();
      const transcript = olderSlice.map((m) => `${m.role === 'user' ? 'Equipe' : 'IA'}: ${m.content}`).join('\n');
      const sumResp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://adm.hpacademy.com.br',
          'X-Title': 'HP Academy ADM',
        },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          messages: [
            {
              role: 'system',
              content:
                'Resuma em no máximo 6 linhas objetivas (em português) os fatos, alunos, valores e decisões já tratados na conversa abaixo, preservando nomes e datas importantes.',
            },
            {
              role: 'user',
              content: `${conv.rolling_summary ? `Resumo anterior:\n${conv.rolling_summary}\n\n` : ''}Novas mensagens:\n${transcript}`,
            },
          ],
        }),
      });
      if (!sumResp.ok) return;
      const sumJson = await sumResp.json();
      const newSummary = sumJson?.choices?.[0]?.message?.content?.trim();
      if (!newSummary) return;

      await supabaseRest('adm', `ai_conversations?id=eq.${encodeURIComponent(conv.id)}`, {
        method: 'PATCH',
        body: {
          rolling_summary: newSummary.slice(0, 1800),
          summary_upto_message_id: olderSlice[olderSlice.length - 1]?.id || null,
        },
      });

      // Expurgo leve de mensagens brutas com mais de 90 dias (mantendo rolling_summary e ai_audit_logs intactos)
      const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
      await supabaseRest('adm', `ai_messages?created_at=lt.${encodeURIComponent(cutoff)}`, {
        method: 'DELETE',
      });
    } catch {
      // background best-effort
    }
  }

  if (pathname === '/api/ai/conversations' && req.method === 'GET') {
    const listResp = await supabaseRest(
      'adm',
      `ai_conversations?user_id=eq.${encodeURIComponent(user.id)}&source=eq.web&select=id,title,last_message_at,created_at&order=last_message_at.desc&limit=25`
    );
    const conversations = listResp.ok ? await listResp.json() : [];
    return sendJson(res, 200, { conversations });
  }

  if (pathname === '/api/ai/conversation' && req.method === 'GET') {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const requestedId = reqUrl.searchParams.get('id');
    let conv = null;
    if (requestedId) {
      const cResp = await supabaseRest(
        'adm',
        `ai_conversations?id=eq.${encodeURIComponent(requestedId)}&user_id=eq.${encodeURIComponent(user.id)}&limit=1`
      );
      conv = cResp.ok ? (await cResp.json())?.[0] : null;
    }
    if (!conv) {
      conv = await getOrCreateAiConversation(user.id, 'web', false);
    }
    if (!conv) return sendJson(res, 200, { conversationId: null, title: '', messages: [] });

    const msgsResp = await supabaseRest(
      'adm',
      `ai_messages?conversation_id=eq.${encodeURIComponent(conv.id)}&select=id,role,content,action_card,created_at&order=created_at.asc&limit=40`
    );
    const rows = msgsResp.ok ? await msgsResp.json() : [];
    return sendJson(res, 200, {
      conversationId: conv.id,
      title: conv.title || 'Conversa ADM',
      messages: rows.map((r) => ({
        id: r.id,
        role: r.role,
        content: r.content,
        actionCard: r.action_card || null,
        createdAt: r.created_at,
      })),
    });
  }

  if (pathname === '/api/ai/conversation/new' && req.method === 'POST') {
    const conv = await getOrCreateAiConversation(user.id, 'web', true);
    return sendJson(res, 200, { conversationId: conv?.id || null });
  }

  if (pathname === '/api/ai/chat' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const { message, history, attachmentDataUrl, userName, conversationId } = body;

    let conv = null;
    if (conversationId) {
      const cResp = await supabaseRest(
        'adm',
        `ai_conversations?id=eq.${encodeURIComponent(conversationId)}&user_id=eq.${encodeURIComponent(user.id)}&limit=1`
      );
      conv = cResp.ok ? (await cResp.json())?.[0] : null;
    }
    if (!conv) {
      conv = await getOrCreateAiConversation(user.id, 'web', false);
    }

    // Recupera últimas 12 mensagens persistidas do banco (fallback para history do cliente)
    let persistedHistory = Array.isArray(history) ? history : [];
    if (conv?.id) {
      const mResp = await supabaseRest(
        'adm',
        `ai_messages?conversation_id=eq.${encodeURIComponent(conv.id)}&select=role,content&order=created_at.desc&limit=12`
      );
      if (mResp.ok) {
        const dbMsgs = await mResp.json();
        if (dbMsgs.length > 0) {
          persistedHistory = dbMsgs.reverse();
        }
      }
      await supabaseRest('adm', 'ai_messages', {
        method: 'POST',
        prefer: 'return=minimal',
        body: [
          {
            conversation_id: conv.id,
            role: 'user',
            content: message || (attachmentDataUrl ? '[Comprovante anexado]' : ''),
          },
        ],
      });

      // Auto-nomeia a conversa a partir da primeira pergunta do usuário (em vez de manter "Conversa ADM")
      const cleanFirst = String(message || '').replace(/\s+/g, ' ').trim();
      if (cleanFirst && (!conv.title || conv.title === 'Conversa ADM')) {
        const autoTitle = cleanFirst.length > 44 ? `${cleanFirst.slice(0, 41).trim()}...` : cleanFirst;
        await supabaseRest('adm', `ai_conversations?id=eq.${encodeURIComponent(conv.id)}`, {
          method: 'PATCH',
          body: { title: autoTitle },
        });
        conv.title = autoTitle;
      }
    }

    const context = await buildDatabaseContextSnapshot();
    const ai = await runOpenRouterAssistant({
      userMessage: message || '',
      history: persistedHistory,
      rollingSummary: conv?.rolling_summary || '',
      attachmentDataUrl: attachmentDataUrl || null,
      context,
    });

    const formattedActionCard = ai.action_card
      ? { ...ai.action_card, status: 'pending' }
      : null;

    if (conv?.id) {
      await supabaseRest('adm', 'ai_messages', {
        method: 'POST',
        prefer: 'return=minimal',
        body: [
          {
            conversation_id: conv.id,
            role: 'assistant',
            content: ai.reply || 'Pronto!',
            action_card: formattedActionCard,
          },
        ],
      });
      await supabaseRest('adm', `ai_conversations?id=eq.${encodeURIComponent(conv.id)}`, {
        method: 'PATCH',
        body: { last_message_at: new Date().toISOString() },
      });
      // Sumarização e expurgo em background sem travar resposta
      maybeSummarizeConversationBg(conv);
    }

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
      conversationId: conv?.id || null,
      reply: ai.reply,
      actionCard: formattedActionCard,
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

  // ---------------------------------------------------------------------------
  // Calendário: Aviso de Aula Cancelada aos Alunos/Responsáveis (WhatsApp)
  // ---------------------------------------------------------------------------
  if (pathname === '/api/calendar/notify-cancellation' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const { message, recipients } = body;
    if (!message || !Array.isArray(recipients) || recipients.length === 0) {
      return sendJson(res, 400, { error: 'Mensagem e ao menos um destinatário são obrigatórios.' });
    }

    const instanceName = await resolveClientWhatsAppInstance();
    if (!EVOLUTION_API_URL || !EVOLUTION_API_KEY || !instanceName) {
      return sendJson(res, 503, { error: 'Evolution API ou instância WhatsApp não configurada.' });
    }

    let sentCount = 0;
    const errors = [];
    for (const r of recipients) {
      const cleanPhone = normalizeBrPhone(r.phone);
      if (cleanPhone.length < 12) {
        errors.push(`${r.studentName || 'Aluno'}: sem WhatsApp cadastrado`);
        continue;
      }
      const personalized = String(message)
        .replace(/\{\{aluno\}\}/gi, r.studentName || '')
        .replace(/\{\{responsavel\}\}/gi, r.guardianName || r.studentName || '');

      const evoResp = await fetch(
        `${EVOLUTION_API_URL}/message/sendText/${encodeURIComponent(instanceName)}`,
        {
          method: 'POST',
          headers: { apikey: EVOLUTION_API_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ number: cleanPhone, text: personalized }),
        }
      );
      if (evoResp.ok) {
        sentCount += 1;
      } else {
        errors.push(`${r.studentName || cleanPhone}: falha no envio`);
      }
    }

    return sendJson(res, 200, { ok: true, sentCount, errors });
  }

  // ---------------------------------------------------------------------------
  // Calendário: Enviar Grade de Horários no WhatsApp (aluno ou número livre)
  // ---------------------------------------------------------------------------
  if (pathname === '/api/calendar/send-schedule-whatsapp' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const { phone, message } = body;
    const cleanPhone = normalizeBrPhone(phone);
    if (cleanPhone.length < 12 || !message) {
      return sendJson(res, 400, { error: 'Informe um número de WhatsApp válido com DDD e o texto da grade.' });
    }

    const instanceName = await resolveClientWhatsAppInstance();
    if (!EVOLUTION_API_URL || !EVOLUTION_API_KEY || !instanceName) {
      return sendJson(res, 503, { error: 'Evolution API ou instância WhatsApp não configurada.' });
    }

    const evoResp = await fetch(
      `${EVOLUTION_API_URL}/message/sendText/${encodeURIComponent(instanceName)}`,
      {
        method: 'POST',
        headers: { apikey: EVOLUTION_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ number: cleanPhone, text: String(message) }),
      }
    );
    if (!evoResp.ok) {
      const detail = await evoResp.text();
      return sendJson(res, 502, { error: `Falha ao enviar grade via WhatsApp: ${detail}` });
    }

    return sendJson(res, 200, { ok: true });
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
    if (typeof body.pagbank_token === 'string' && body.pagbank_token.trim()) {
      await upsertSecret('pagbank_token', body.pagbank_token.trim(), user.id);
    }
    if (typeof body.smtp_password === 'string' && body.smtp_password.trim()) {
      await upsertSecret('smtp_password', body.smtp_password.trim(), user.id);
    }
    const status = await getSecretsStatus();
    return sendJson(res, 200, { ok: true, ...status });
  }

  // Testar conexão SMTP (login fácil em Configurações)
  if (pathname === '/api/settings/smtp-test' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const targetEmail = String(body.testTo || body.smtp_user || '').trim();
    const cfg = await getSmtpConfig(body);
    const to = targetEmail || cfg.user;
    if (!to) {
      return sendJson(res, 400, { error: 'Informe o e-mail (ex: secretaria@hpacademy.com.br) para testar.' });
    }
    await sendSmtpEmail({
      to,
      subject: '✅ Teste de Conexão — HP Academy ADM',
      text: `Olá! O e-mail ${cfg.user} foi conectado com sucesso ao sistema HP Academy ADM e já está pronto para enviar contratos digitais.`,
      html: `<div style="font-family: Arial, sans-serif; padding: 16px; color: #0f1f38;">
        <h3 style="color: #012d63; margin-top: 0;">✅ E-mail conectado com sucesso!</h3>
        <p>A conta <strong>${cfg.user}</strong> está configurada corretamente no <strong>HP Academy ADM</strong> e pronta para enviar contratos digitais aos responsáveis.</p>
      </div>`,
      override: body,
    });
    return sendJson(res, 200, {
      ok: true,
      message: `Conectado! Enviamos um e-mail de teste para ${to}.`,
    });
  }

  // Gerar e enviar contrato(s) digital(is) em ENVELOPE ÚNICO (1 único link, 1 e-mail, 1 WhatsApp)
  if (pathname === '/api/contracts/create-and-send' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const {
      studentId,
      academicYear,
      sendEmail = true,
      sendWhatsApp = true,
      items = [],
    } = body;

    if (!studentId || !Array.isArray(items) || items.length === 0) {
      return sendJson(res, 400, { error: 'Informe o aluno e ao menos um contrato para gerar.' });
    }

    const stuResp = await supabaseRest(
      'adm',
      `students?id=eq.${encodeURIComponent(studentId)}&select=*&limit=1`
    );
    const student = stuResp.ok ? (await stuResp.json())?.[0] : null;
    if (!student) return sendJson(res, 404, { error: 'Aluno não encontrado.' });

    const recipientName = student.guardian_name || student.full_name;
    const recipientEmail = (student.guardian_email || '').trim();
    const recipientPhone = normalizeBrPhone(student.guardian_whatsapp || student.whatsapp || '');
    const recipientCpf = student.guardian_cpf || '';

    const origin = req.headers.origin || 'https://adm.hpacademy.com.br';
    const todayBr = new Date().toLocaleDateString('pt-BR');

    // Envelope único: 1 único link para o responsável ler e assinar todos os contratos de uma vez
    const envelopeToken = crypto.randomBytes(18).toString('hex');
    const envelopeSignUrl = `${origin}/contrato/${envelopeToken}`;
    const envelopeTitles = items.map((it) => it.title);
    const envelopeSummary =
      items.length === 1
        ? items[0].title
        : `${items.length} Contratos (${envelopeTitles.join(' · ')})`;

    // 1. PRIMEIRO cancela contratos anteriores ainda não assinados (pending/viewed) do mesmo aluno/ano/escopo
    // para evitar links duplicados ou antigos ativos (preservando intactos os já assinados).
    const targetYear = Number(academicYear) || new Date().getFullYear();
    for (const item of items) {
      const scopeVal = item.scope || 'SSA';
      const teacherFilter = item.teacherId
        ? `&teacher_id=eq.${encodeURIComponent(item.teacherId)}`
        : '&teacher_id=is.null';
      await supabaseRest(
        'adm',
        `student_contracts?student_id=eq.${encodeURIComponent(student.id)}&academic_year=eq.${targetYear}&scope=eq.${encodeURIComponent(scopeVal)}${teacherFilter}&status=in.(pending,viewed)`,
        {
          method: 'PATCH',
          body: { status: 'cancelled' },
        }
      );
    }

    // 2. Grava cada contrato individualmente no banco (com seu próprio token, texto congelado e Hash SHA-256),
    // todos ligados pelo mesmo envelope_token. Nunca envia link sem antes confirmar a gravação!
    const rowsToInsert = items.map((item) => {
      const individualToken = crypto.randomBytes(18).toString('hex');
      const renderedBody = renderContractTemplate(item.template, {
        nome_aluno: student.full_name,
        matricula: student.registration_number,
        nome_responsavel: recipientName,
        cpf_responsavel: recipientCpf || 'Não informado',
        email_responsavel: recipientEmail || 'Não informado',
        whatsapp_responsavel: student.guardian_whatsapp || student.whatsapp || 'Não informado',
        cursos_turmas: item.coursesSummary || 'Conforme matrícula',
        valor_mensal: item.monthlyTotalLabel || 'Conforme plano contratado',
        dia_vencimento: String(student.due_day || 5),
        ano_letivo: String(academicYear || new Date().getFullYear()),
        data_hoje: todayBr,
        professor: item.teacherName || 'HP Academy',
        cpf_professor: item.teacherCpf || 'Não informado',
      });
      const documentHash = crypto.createHash('sha256').update(renderedBody, 'utf8').digest('hex');

      return {
        token: individualToken,
        envelope_token: envelopeToken,
        student_id: student.id,
        academic_year: Number(academicYear) || new Date().getFullYear(),
        scope: item.scope || 'SSA',
        teacher_id: item.teacherId || null,
        title: item.title,
        rendered_body: renderedBody,
        document_hash: documentHash,
        status: 'pending',
        sent_channels: { email: false, whatsapp: false },
        recipient_name: recipientName,
        recipient_email: recipientEmail || null,
        recipient_phone: recipientPhone || null,
        recipient_cpf: recipientCpf || null,
        created_by: user.id,
      };
    });

    const insResp = await supabaseRest('adm', 'student_contracts', {
      method: 'POST',
      prefer: 'return=representation',
      body: rowsToInsert,
    });
    if (!insResp.ok) {
      const dbErrText = await insResp.text().catch(() => '');
      console.error('[Create Contracts DB Error]', insResp.status, dbErrText);
      return sendJson(res, 500, {
        error: `Erro ao salvar contrato no banco de dados (HTTP ${insResp.status}). Verifique se a migration de contratos foi aplicada corretamente.${dbErrText ? ` Detalhe: ${dbErrText.slice(0, 220)}` : ''}`,
      });
    }
    const createdContracts = await insResp.json();
    if (!Array.isArray(createdContracts) || createdContracts.length === 0) {
      return sendJson(res, 500, {
        error: 'O banco não retornou os contratos criados. Tente novamente.',
      });
    }

    const channels = { email: false, whatsapp: false };
    const warnings = [];

    // 2. Só após confirmado no banco, envia 1 único E-mail com o link do envelope
    if (sendEmail) {
      if (!recipientEmail) {
        warnings.push('Responsável sem e-mail cadastrado');
      } else {
        try {
          await sendSmtpEmail({
            to: recipientEmail,
            subject: `Contrato${items.length > 1 ? 's' : ''} Digital${items.length > 1 ? 'is' : ''} HP Academy — ${student.full_name}`,
            text: `Olá ${recipientName}! Segue o link único para leitura e assinatura eletrônica (${envelopeSummary}) de ${student.full_name}: ${envelopeSignUrl}`,
            html: buildContractInviteHtml({
              recipientName,
              studentName: student.full_name,
              contractTitle: envelopeSummary,
              signUrl: envelopeSignUrl,
            }),
          });
          channels.email = true;
        } catch (mailErr) {
          console.error('[Contract Email Send Error]', mailErr);
          warnings.push(
            `E-mail: ${mailErr instanceof Error ? mailErr.message : 'erro SMTP'}`
          );
        }
      }
    }

    // 3. E 1 única mensagem no WhatsApp com o link do envelope
    if (sendWhatsApp) {
      const instanceName = await resolveClientWhatsAppInstance();
      if (recipientPhone.length < 12) {
        warnings.push('Responsável sem WhatsApp válido');
      } else if (!EVOLUTION_API_URL || !EVOLUTION_API_KEY || !instanceName) {
        warnings.push('WhatsApp: Evolution API não configurada');
      } else {
        const listLines = items.map((it, idx) => `${idx + 1}. ${it.title}`).join('\n');
        const waText = [
          `Olá *${recipientName}*! Tudo bem?`,
          '',
          `O${items.length > 1 ? 's' : ''} contrato${items.length > 1 ? 's' : ''} do(a) aluno(a) *${student.full_name}* já está${items.length > 1 ? 'ão' : ''} pronto${items.length > 1 ? 's' : ''} para leitura e assinatura eletrônica em um único link:`,
          '',
          listLines,
          '',
          `📄 ${envelopeSignUrl}`,
          '',
          'Basta abrir o link, conferir os dados e clicar em *Aceitar e Assinar*. — *Equipe HP Academy*',
        ].join('\n');

        const evoResp = await fetch(
          `${EVOLUTION_API_URL}/message/sendText/${encodeURIComponent(instanceName)}`,
          {
            method: 'POST',
            headers: { apikey: EVOLUTION_API_KEY, 'Content-Type': 'application/json' },
            body: JSON.stringify({ number: recipientPhone, text: waText }),
          }
        );
        if (evoResp.ok) {
          channels.whatsapp = true;
        } else {
          const evoErr = await evoResp.text().catch(() => '');
          console.error('[Contract WhatsApp Send Error]', evoResp.status, evoErr);
          warnings.push(
            `WhatsApp: falha no envio (${evoResp.status}${evoErr ? ` - ${evoErr.slice(0, 120)}` : ''})`
          );
        }
      }
    }

    // 4. Atualiza os canais efetivamente enviados nos contratos gravados
    if (channels.email || channels.whatsapp) {
      await supabaseRest(
        'adm',
        `student_contracts?envelope_token=eq.${encodeURIComponent(envelopeToken)}`,
        {
          method: 'PATCH',
          body: { sent_channels: channels },
        }
      );
      for (const c of createdContracts) {
        c.sent_channels = channels;
      }
    }

    return sendJson(res, 200, {
      ok: true,
      envelopeToken,
      envelopeSignUrl,
      channels,
      contracts: createdContracts,
      warnings,
    });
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

  // ---------------------------------------------------------------------------
  // Gateway Multi-Provedor (Asaas ou PagBank — Link de Pagamento Caixa HP)
  // ---------------------------------------------------------------------------
  if (pathname === '/api/gateway/charge' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const { studentId, installmentId, amount, dueDate, description, overrideGateway } = body;

    const cfgResp = await supabaseRest(
      'adm',
      'settings?id=eq.true&select=payment_gateway_default,asaas_environment,pagbank_environment'
    );
    const cfg = cfgResp.ok ? (await cfgResp.json())?.[0] : null;
    const provider = overrideGateway || cfg?.payment_gateway_default || 'asaas';

    const stuResp = await supabaseRest(
      'adm',
      `students?id=eq.${encodeURIComponent(studentId)}&select=*`
    );
    const student = stuResp.ok ? (await stuResp.json())?.[0] : null;
    if (!student) {
      return sendJson(res, 404, { error: 'Aluno não encontrado.' });
    }

    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      return sendJson(res, 400, { error: 'Valor inválido para cobrança.' });
    }

    // --- ADAPTER PAGBANK (Checkout / Link de Pagamento) ---
    if (provider === 'pagbank') {
      const pagbankToken = await getSecretValue('pagbank_token', process.env.PAGBANK_TOKEN);
      if (!pagbankToken) {
        return sendJson(res, 503, {
          error:
            'Token do PagBank não configurado. Cadastre o token em Configurações > Gateways de Pagamento ou altere o gateway padrão para Asaas.',
        });
      }
      const pbEnv = cfg?.pagbank_environment || 'sandbox';
      const pbBase =
        pbEnv === 'production' ? 'https://api.pagseguro.com' : 'https://sandbox.api.pagseguro.com';

      const referenceId = installmentId || `HP-${student.registration_number}-${Date.now()}`;
      const amountCents = Math.round(numericAmount * 100);
      const cleanCpf = (student.guardian_cpf || '').replace(/\D/g, '');
      const cleanPhone = (student.guardian_whatsapp || student.whatsapp || '').replace(/\D/g, '').replace(/^55/, '');

      const checkoutPayload = {
        reference_id: referenceId,
        customer_modifiable: true,
        customer: {
          name: student.guardian_name || student.full_name,
          email: student.guardian_email || undefined,
          tax_id: cleanCpf.length === 11 || cleanCpf.length === 14 ? cleanCpf : undefined,
          phone:
            cleanPhone.length >= 10
              ? { country: '+55', area: cleanPhone.slice(0, 2), number: cleanPhone.slice(2) }
              : undefined,
        },
        items: [
          {
            reference_id: referenceId,
            name: (description || 'Mensalidade HP Academy — SSA').slice(0, 64),
            quantity: 1,
            unit_amount: amountCents,
          },
        ],
        payment_methods: [{ type: 'PIX' }, { type: 'BOLETO' }, { type: 'CREDIT_CARD' }],
        notification_urls: ['https://adm.hpacademy.com.br/api/webhooks/pagbank'],
      };

      const pbResp = await fetch(`${pbBase}/checkouts`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${pagbankToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(checkoutPayload),
      });
      const pbData = await pbResp.json().catch(() => ({}));
      if (!pbResp.ok || !pbData?.id) {
        return sendJson(res, 502, {
          error:
            pbData?.error_messages?.[0]?.description ||
            pbData?.message ||
            'Erro ao gerar Link de Pagamento no PagBank.',
        });
      }

      const payLinkObj = Array.isArray(pbData.links)
        ? pbData.links.find((l) => l.rel === 'PAY')
        : null;
      const paymentUrl = payLinkObj?.href || null;

      if (installmentId) {
        await supabaseRest('adm', `installments?id=eq.${encodeURIComponent(installmentId)}`, {
          method: 'PATCH',
          body: {
            gateway_provider: 'pagbank',
            gateway_payment_id: pbData.id,
            gateway_invoice_url: paymentUrl,
          },
        });
      }

      return sendJson(res, 200, {
        ok: true,
        provider: 'pagbank',
        paymentId: pbData.id,
        invoiceUrl: paymentUrl,
      });
    }

    // --- ADAPTER ASAAS (Link de Pagamento Unificado) ---
    const asaasKey = await getSecretValue('asaas_api_key', process.env.ASAAS_API_KEY);
    if (!asaasKey) {
      return sendJson(res, 503, {
        error:
          'Chave API do Asaas não configurada. Adicione a chave em Configurações > Gateways de Pagamento.',
      });
    }

    const asaasEnv = cfg?.asaas_environment || 'sandbox';
    const asaasBase =
      asaasEnv === 'production' ? 'https://api.asaas.com/v3' : 'https://sandbox.asaas.com/api/v3';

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
        billingType: 'UNDEFINED', // Cliente escolhe PIX, Boleto ou Cartão no link do Asaas
        value: numericAmount,
        dueDate: dueDate || new Date().toISOString().slice(0, 10),
        description: description || 'Mensalidade HP Academy — SSA',
      }),
    });
    const payData = await payResp.json();
    if (!payResp.ok || !payData?.id) {
      return sendJson(res, 502, {
        error: payData?.errors?.[0]?.description || 'Erro ao gerar link de cobrança no Asaas.',
      });
    }

    const invoiceUrl = payData.invoiceUrl || payData.bankSlipUrl || null;
    if (installmentId) {
      await supabaseRest('adm', `installments?id=eq.${encodeURIComponent(installmentId)}`, {
        method: 'PATCH',
        body: {
          asaas_payment_id: payData.id,
          asaas_invoice_url: invoiceUrl,
          gateway_provider: 'asaas',
          gateway_payment_id: payData.id,
          gateway_invoice_url: invoiceUrl,
        },
      });
    }

    return sendJson(res, 200, {
      ok: true,
      provider: 'asaas',
      paymentId: payData.id,
      invoiceUrl,
    });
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
