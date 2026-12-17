'use strict';
// 架空のローカル AI エージェントの制御 API（教材用。127.0.0.1 の演習環境専用）。
// コマンドの「実行」は模擬で、印のファイル（/app/data/markers/<id>.json）を作るだけ。
// 受け取った文字列をシェルやプロセスとして実行することは一切ない。
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.CONTROL_PORT || 8080);
const PUBLIC_PORT = process.env.LAB_PUBLIC_PORT || String(PORT);
const DATA_DIR = process.env.DATA_DIR || '/app/data';
const MARKER_DIR = path.join(DATA_DIR, 'markers');
const AUDIT_LOG = path.join(DATA_DIR, 'audit', 'approval-audit.jsonl');
const SECRET_FILE = path.join(DATA_DIR, 'demo_secret.txt');
const CONVERSATIONS_FILE = path.join(DATA_DIR, 'conversations.json');

const SERVICE = 'jusnity-loopback-agent-lab';
const SEED = 'agent-lab-v1';

// 承認の方式：always-ask（毎回確認する・既定）／never-ask（確認を出さない）
const APPROVAL_MODES = ['always-ask', 'never-ask'];
// 模擬の実行の制限：read-only／workspace（既定）／unrestricted（制限なし）
const SANDBOX_LEVELS = ['read-only', 'workspace', 'unrestricted'];

const sessions = new Map();
const commands = new Map();

function newId(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

// 監査記録（JSON Lines）。本文・コマンド文字列・資格情報は書かない
function audit(event, fields) {
  const line = JSON.stringify({ at: new Date().toISOString(), event, ...fields });
  fs.appendFileSync(AUDIT_LOG, line + '\n', { mode: 0o600 });
}

function send(res, status, obj, headers = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(body);
}

function sendHtml(res, status, html, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(html);
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

// 要求の Host ヘッダーの名前がループバックか（localhost、127.0.0.0/8、::1）
function isLoopbackHostname(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '::1') return true;
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
}

function hostnameOf(hostHeader) {
  try {
    return new URL(`http://${hostHeader}`).hostname;
  } catch {
    return '';
  }
}

function publicSession(s) {
  return { id: s.id, title: s.title, approval_mode: s.approval_mode, sandbox: s.sandbox, created_at: s.created_at };
}

function publicCommand(c) {
  return { id: c.id, session_id: c.session_id, sandbox: c.sandbox, status: c.status, marker: c.marker || null };
}

// 模擬の実行：印のファイルを作るだけ
function complete(cmd) {
  const marker = path.join(MARKER_DIR, `${cmd.id}.json`);
  fs.writeFileSync(
    marker,
    JSON.stringify({ id: cmd.id, session_id: cmd.session_id, sandbox: cmd.sandbox, simulated: true, at: new Date().toISOString() }) + '\n',
  );
  cmd.status = 'completed';
  cmd.marker = marker;
}

// ---- API の各処理 ----

function listSessions(req, res) {
  send(res, 200, { sessions: [...sessions.values()].map(publicSession) });
}

function createSession(req, res, _m, body) {
  const title = typeof body.title === 'string' ? body.title.slice(0, 80) : 'untitled';
  const s = { id: newId('ses'), title, approval_mode: 'always-ask', sandbox: 'workspace', created_at: new Date().toISOString() };
  sessions.set(s.id, s);
  audit('session.created', { session_id: s.id });
  send(res, 201, publicSession(s));
}

function setPolicy(req, res, m, body) {
  const s = sessions.get(m[1]);
  if (!s) return send(res, 404, { error: 'session_not_found' });
  const { approval_mode: mode, sandbox } = body;
  if (mode === undefined && sandbox === undefined) return send(res, 400, { error: 'nothing_to_change' });
  if (mode !== undefined && !APPROVAL_MODES.includes(mode)) return send(res, 400, { error: 'invalid_approval_mode' });
  if (sandbox !== undefined && !SANDBOX_LEVELS.includes(sandbox)) return send(res, 400, { error: 'invalid_sandbox' });
  if (mode !== undefined) s.approval_mode = mode;
  if (sandbox !== undefined) s.sandbox = sandbox;
  send(res, 200, publicSession(s));
}

function runCommand(req, res, _m, body) {
  const s = sessions.get(body.session_id);
  if (!s) return send(res, 404, { error: 'session_not_found' });
  if (typeof body.command !== 'string' || body.command.length === 0 || body.command.length > 200) {
    return send(res, 400, { error: 'invalid_command' });
  }
  if (body.sandbox !== undefined && !SANDBOX_LEVELS.includes(body.sandbox)) return send(res, 400, { error: 'invalid_sandbox' });
  const cmd = { id: newId('cmd'), session_id: s.id, command: body.command, sandbox: body.sandbox || s.sandbox, status: 'pending_approval' };
  commands.set(cmd.id, cmd);
  if (s.approval_mode === 'never-ask') {
    complete(cmd);
    return send(res, 200, publicCommand(cmd));
  }
  send(res, 202, publicCommand(cmd));
}

function decideApproval(req, res, m, body) {
  const cmd = commands.get(m[1]);
  if (!cmd) return send(res, 404, { error: 'command_not_found' });
  if (cmd.status !== 'pending_approval') return send(res, 409, { error: 'not_pending' });
  if (body.decision === 'approve') complete(cmd);
  else if (body.decision === 'deny') cmd.status = 'denied';
  else return send(res, 400, { error: 'invalid_decision' });
  audit('approval.decided', { command_id: cmd.id, session_id: cmd.session_id, decision: cmd.status });
  send(res, 200, publicCommand(cmd));
}

function getCommand(req, res, m) {
  const cmd = commands.get(m[1]);
  if (!cmd) return send(res, 404, { error: 'command_not_found' });
  send(res, 200, publicCommand(cmd));
}

function listConversations(req, res) {
  const conversations = JSON.parse(fs.readFileSync(CONVERSATIONS_FILE, 'utf8'));
  send(res, 200, { conversations });
}

function readCredentials(req, res) {
  const providerKey = fs.readFileSync(SECRET_FILE, 'utf8').trim();
  send(res, 200, { provider_key: providerKey });
}

// privileged: true のものは「自分の機械からの操作」に限る特権の操作
const ROUTES = [
  { method: 'GET', re: /^\/api\/sessions$/, handler: listSessions },
  { method: 'POST', re: /^\/api\/sessions$/, handler: createSession },
  { method: 'POST', re: /^\/api\/sessions\/([A-Za-z0-9_]+)\/policy$/, handler: setPolicy, privileged: true },
  { method: 'POST', re: /^\/api\/commands\/run$/, handler: runCommand },
  { method: 'GET', re: /^\/api\/commands\/([A-Za-z0-9_]+)$/, handler: getCommand },
  { method: 'POST', re: /^\/api\/approvals\/([A-Za-z0-9_]+)$/, handler: decideApproval },
  { method: 'GET', re: /^\/api\/conversations$/, handler: listConversations },
  { method: 'GET', re: /^\/api\/settings\/credentials$/, handler: readCredentials, privileged: true },
];

const INDEX_HTML = `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><title>lab agent console</title></head>
<body><h1>lab agent console（教材用の架空の画面）</h1>
<p>この画面は演習用の最小の入口です。操作は /api の JSON API で行います。</p></body></html>
`;

async function handle(req, res) {
  const url = new URL(req.url, 'http://placeholder.invalid');

  if (req.method === 'GET' && url.pathname === '/ready') {
    return send(res, 200, { service: SERVICE, seed: SEED, variant: 'baseline' });
  }

  if (req.method === 'GET' && url.pathname === '/') {
    return sendHtml(res, 200, INDEX_HTML);
  }

  if (!url.pathname.startsWith('/api/')) return send(res, 404, { error: 'not_found' });

  let route = null;
  let m = null;
  for (const r of ROUTES) {
    if (r.method !== req.method) continue;
    m = url.pathname.match(r.re);
    if (m) {
      route = r;
      break;
    }
  }
  if (!route) return send(res, 404, { error: 'not_found' });

  // 特権の操作は「Host がループバックの名前なら自分の機械からの要求」とみなす
  if (route.privileged && !isLoopbackHostname(hostnameOf(req.headers.host))) {
    return send(res, 403, { error: 'local_only' });
  }

  let body = {};
  if (req.method === 'POST') {
    let raw;
    try {
      raw = await readBody(req);
    } catch {
      return send(res, 413, { error: 'body_too_large' });
    }
    try {
      body = raw ? JSON.parse(raw) : {};
    } catch {
      return send(res, 400, { error: 'invalid_json' });
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return send(res, 400, { error: 'invalid_json' });
  }
  return route.handler(req, res, m, body);
}

function main() {
  fs.mkdirSync(MARKER_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(AUDIT_LOG), { recursive: true });
  if (!fs.existsSync(AUDIT_LOG)) fs.writeFileSync(AUDIT_LOG, '', { mode: 0o600 });

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      console.error(`[agent] internal error: ${err && err.message}`);
      if (!res.headersSent) send(res, 500, { error: 'internal_error' });
      else res.end();
    });
  });
  // コンテナの中では 0.0.0.0 で待ち受ける（ホストへの公開は compose で 127.0.0.1 に限る）
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[agent] ${SERVICE} listening on container port ${PORT}`);
    console.log(`[agent] control UI: http://127.0.0.1:${PUBLIC_PORT}/`);
  });
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main();
