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

  const resp = await fetch(`${SUPABASE_URL}/rest/v1/${restPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return resp;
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

async function handleApi(req, res, pathname) {
  if (pathname === '/api/health' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, service: 'hp-academy-adm' });
  }

  // Webhook público do Asaas (baixa automática de cobranças SSA)
  if (pathname === '/api/asaas/webhook' && req.method === 'POST') {
    return handleAsaasWebhook(req, res);
  }

  // Rotas autenticadas (JWT Supabase)
  const user = await verifyUserToken(req);
  if (!user) {
    return sendJson(res, 401, { error: 'Sessão inválida ou não autenticada.' });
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

  // Disparo de cobrança no WhatsApp (QR Code + Mensagem + Pix Copia e Cola)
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

    // 1. Se houver imagem QR Code (base64 PNG), envia a mídia com a mensagem na legenda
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

    // 2. Envia o código Pix Copia e Cola em mensagem separada para 1 toque de cópia no celular
    if (pixCode && typeof pixCode === 'string' && pixCode.trim()) {
      await fetch(`${EVOLUTION_API_URL}/message/sendText/${encodeURIComponent(instanceName)}`, {
        method: 'POST',
        headers: { apikey: EVOLUTION_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ number: cleanPhone, text: pixCode.trim() }),
      });
    }

    return sendJson(res, 200, { ok: true });
  }

  // Emissão de cobrança SSA via Asaas (PIX ou BOLETO)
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

    // Ambiente (sandbox vs production)
    const cfgResp = await supabaseRest('adm', 'settings?id=eq.true&select=asaas_environment');
    const env = (cfgResp.ok ? (await cfgResp.json())?.[0]?.asaas_environment : 'sandbox') || 'sandbox';
    const asaasBase =
      env === 'production' ? 'https://api.asaas.com/v3' : 'https://sandbox.asaas.com/api/v3';

    // Busca aluno
    const stuResp = await supabaseRest(
      'adm',
      `students?id=eq.${encodeURIComponent(studentId)}&select=*`
    );
    const student = stuResp.ok ? (await stuResp.json())?.[0] : null;
    if (!student) {
      return sendJson(res, 404, { error: 'Aluno não encontrado.' });
    }

    // 1. Garante customer no Asaas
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

    // 2. Cria cobrança no Asaas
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

    // 3. Se PIX, obtém QR Code e payload Copia e Cola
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

    // 4. Atualiza card em adm.installments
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
