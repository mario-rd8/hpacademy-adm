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
  const resp = await fetch(`${SUPABASE_URL}/rest/v1/secrets?on_conflict=key`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
      'Content-Profile': 'adm',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify([{ key, value, updated_by: userId, updated_at: new Date().toISOString() }]),
  });
  if (!resp.ok) {
    throw new Error(`Falha ao salvar segredo ${key}: ${resp.status}`);
  }
}

async function getSecretsStatus() {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return {
      openrouter_configured: Boolean(process.env.OPENROUTER_API_KEY),
      asaas_configured: Boolean(process.env.ASAAS_API_KEY),
    };
  }
  const resp = await fetch(`${SUPABASE_URL}/rest/v1/secrets?select=key,value`, {
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      'Accept-Profile': 'adm',
    },
  });
  if (!resp.ok) {
    return {
      openrouter_configured: Boolean(process.env.OPENROUTER_API_KEY),
      asaas_configured: Boolean(process.env.ASAAS_API_KEY),
    };
  }
  const rows = await resp.json();
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    openrouter_configured: Boolean(map.openrouter_api_key || process.env.OPENROUTER_API_KEY),
    asaas_configured: Boolean(map.asaas_api_key || process.env.ASAAS_API_KEY),
  };
}

async function handleApi(req, res, pathname) {
  if (pathname === '/api/health' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, service: 'hp-academy-adm' });
  }

  // Rotas autenticadas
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
    if (!EVOLUTION_API_URL || !EVOLUTION_API_KEY || !instanceName) {
      return sendJson(res, 503, { error: 'Evolution API ou instância WhatsApp não configurada no servidor.' });
    }

    const text = `💡 *Ideia para o ADM — HP Academy*\n*Enviada por:* ${authorName || 'Equipe'}\n\n${message}`;
    const evoResp = await fetch(`${EVOLUTION_API_URL}/message/sendText/${encodeURIComponent(instanceName)}`, {
      method: 'POST',
      headers: {
        apikey: EVOLUTION_API_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ number: targetPhone, text }),
    });

    if (!evoResp.ok) {
      const detail = await evoResp.text();
      return sendJson(res, 502, { error: `Falha ao enviar via Evolution API: ${detail}` });
    }
    return sendJson(res, 200, { ok: true });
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
