// Ajan Paneli: shows Claude Code / Cursor limits and which agent is working.
// Reads local state written by ~/.claude/agent-panel/{hook,statusline,cursor-run}.js.
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const os = require('os');

const STATE_DIR = path.join(os.homedir(), '.claude', 'agent-panel');
const files = {
  activity: path.join(STATE_DIR, 'activity.json'),
  limits: path.join(STATE_DIR, 'claude-limits.json'),
  history: path.join(STATE_DIR, 'history.jsonl'),
  cursorUsage: path.join(STATE_DIR, 'cursor-usage.json'),
};

// Cursor usage: runs cursor_usage.py (drives the official cursor-agent /usage screen).
const { execFile } = require('child_process');
let cursorBusy = false;
let lastCursorFetch = 0;

function findUv() {
  const exe = 'uv.exe';
  for (const dir of (process.env.PATH || process.env.Path || '').split(path.delimiter)) {
    if (dir && fs.existsSync(path.join(dir, exe))) return path.join(dir, exe);
  }
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const wingetDir = path.join(local, 'Microsoft', 'WinGet', 'Packages');
  try {
    for (const d of fs.readdirSync(wingetDir)) {
      if (d.startsWith('astral-sh.uv') && fs.existsSync(path.join(wingetDir, d, exe))) return path.join(wingetDir, d, exe);
    }
  } catch { /* none */ }
  for (const p of [path.join(os.homedir(), '.local', 'bin', exe), path.join(os.homedir(), '.cargo', 'bin', exe)]) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function fetchCursorUsage(force = false) {
  return new Promise((resolve) => {
    if (cursorBusy || (!force && Date.now() - lastCursorFetch < 2 * 60e3)) return resolve();
    const uv = findUv();
    if (!uv) return resolve();
    cursorBusy = true;
    lastCursorFetch = Date.now();
    execFile(uv, ['run', '--quiet', '--no-project', '--with', 'pywinpty', 'python', '-I', path.join(STATE_DIR, 'cursor_usage.py')],
      { cwd: STATE_DIR, timeout: 120e3, windowsHide: true }, () => { cursorBusy = false; resolve(); });
  });
}

const CREDENTIALS = path.join(os.homedir(), '.claude', '.credentials.json');
let lastFetch = 0;
let fetchError = null;

// Reads Claude Code's own OAuth token (never refreshes or writes it) and asks
// Anthropic's usage endpoint for the plan limits. Result goes to claude-limits.json.
async function fetchClaudeUsage(force = false) {
  if (!force && Date.now() - lastFetch < 60e3) return;
  lastFetch = Date.now();
  try {
    const cred = (readJson(CREDENTIALS) || {}).claudeAiOauth;
    if (!cred || !cred.accessToken) { fetchError = 'Claude girişi bulunamadı'; return; }
    if (cred.expiresAt && cred.expiresAt < Date.now()) { fetchError = 'Oturum süresi doldu; Claude\'u kullanınca yenilenir'; return; }
    const res = await fetch('https://api.anthropic.com/api/oauth/usage', {
      headers: { Authorization: `Bearer ${cred.accessToken}`, 'anthropic-beta': 'oauth-2025-04-20' },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) { fetchError = `Anthropic yanıtı: ${res.status}`; return; }
    const j = await res.json();
    const win = (w) => (w && typeof w.utilization === 'number' ? { used: w.utilization, resetsAt: w.resets_at ? Date.parse(w.resets_at) : null } : null);
    const prev = readJson(files.limits) || {};
    const data = {
      ...prev,
      fiveHour: win(j.five_hour),
      sevenDay: win(j.seven_day),
      plan: cred.subscriptionType || prev.plan,
      source: 'api',
      updatedAt: Date.now(),
    };
    const tmp = `${files.limits}.ext.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
    fs.renameSync(tmp, files.limits);
    fetchError = null;
  } catch (e) {
    fetchError = 'Bağlantı hatası';
  }
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function readHistory() {
  try {
    return fs.readFileSync(files.history, 'utf8').trim().split('\n')
      .map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .filter(Boolean);
  } catch { return []; }
}

function buildState() {
  const activity = readJson(files.activity) || {};
  const sessions = Object.values((activity.claude && activity.claude.sessions) || {});
  const working = sessions.filter((s) => s.state === 'working' && Date.now() - s.since < 3 * 3600e3)
    .sort((a, b) => b.since - a.since);
  const runs = Object.values((activity.cursor && activity.cursor.runs) || {})
    .filter((r) => Date.now() - r.since < 2 * 3600e3)
    .sort((a, b) => b.since - a.since);

  const history = readHistory();
  const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
  const cursorToday = history.filter((h) => h.agent === 'cursor' && h.at >= midnight.getTime());
  const byModel = {};
  let tokensIn = 0; let tokensOut = 0; let failed = 0;
  for (const h of cursorToday) {
    const t = h.tokens || {};
    tokensIn += t.input || 0;
    tokensOut += (t.output || 0);
    if (!h.ok) failed += 1;
    byModel[h.model] = (byModel[h.model] || 0) + 1;
  }

  return {
    now: Date.now(),
    claude: { working: working[0] || null, workingCount: working.length },
    cursor: { running: runs[0] || null, runningCount: runs.length },
    limits: readJson(files.limits),
    limitsError: fetchError,
    cursorUsage: readJson(files.cursorUsage),
    cursorUsageLoading: cursorBusy,
    cursorToday: { calls: cursorToday.length, tokensIn, tokensOut, failed, byModel },
    recent: history.slice(-12).reverse(),
  };
}

class PanelProvider {
  constructor(ctx) { this.ctx = ctx; this.view = null; }

  resolveWebviewView(view) {
    this.view = view;
    view.webview.options = { enableScripts: true };
    view.webview.html = html(view.webview);
    view.webview.onDidReceiveMessage((m) => {
      if (m.type === 'ready') this.push();
      if (m.type === 'open') vscode.env.openExternal(vscode.Uri.parse(m.url));
    });
    view.onDidChangeVisibility(() => { if (view.visible) this.push(); });
  }

  push(state = buildState()) {
    if (this.view) this.view.webview.postMessage({ type: 'state', state });
  }
}

function activate(ctx) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  const provider = new PanelProvider(ctx);
  ctx.subscriptions.push(vscode.window.registerWebviewViewProvider('agentPanel.view', provider, {
    webviewOptions: { retainContextWhenHidden: true },
  }));

  const bar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  bar.command = 'workbench.view.extension.agentPanel';
  ctx.subscriptions.push(bar);

  let refresh = () => {
    const s = buildState();
    provider.push(s);
    const parts = [];
    if (s.claude.working) parts.push('$(sparkle) Claude çalışıyor');
    if (s.cursor.running) parts.push(`$(rocket) Cursor · ${s.cursor.running.model}`);
    if (parts.length) {
      bar.text = parts.join('  ');
      bar.tooltip = [s.claude.working && `Claude: ${s.claude.working.task || ''}`, s.cursor.running && `Cursor: ${s.cursor.running.task}`].filter(Boolean).join('\n');
      bar.show();
    } else if (s.limits && s.limits.fiveHour) {
      bar.text = `$(pulse) Claude %${Math.round(s.limits.fiveHour.used)}`;
      bar.tooltip = 'Ajanlar boşta · 5 saatlik Claude kullanımı';
      bar.show();
    } else {
      bar.hide();
    }
  };

  let timer = null;
  const debounced = () => { clearTimeout(timer); timer = setTimeout(refresh, 150); };
  try {
    const w = fs.watch(STATE_DIR, debounced);
    ctx.subscriptions.push({ dispose: () => w.close() });
  } catch { /* fall back to polling only */ }
  const poll = setInterval(refresh, 10000);
  ctx.subscriptions.push({ dispose: () => clearInterval(poll) });

  // Claude limits: every 5 minutes, and soon after Claude finishes a task.
  const usageTick = () => fetchClaudeUsage().then(refresh);
  const usagePoll = setInterval(() => fetchClaudeUsage(true).then(refresh), 5 * 60e3);
  ctx.subscriptions.push({ dispose: () => clearInterval(usagePoll) });
  // Cursor limits: every 15 minutes, and after a delegated Cursor task finishes.
  const cursorTick = (force) => { const p = fetchCursorUsage(force); refresh(); return p.then(refresh); };
  const cursorPoll = setInterval(() => cursorTick(true), 15 * 60e3);
  ctx.subscriptions.push({ dispose: () => clearInterval(cursorPoll) });

  let wasWorking = false;
  let wasCursor = false;
  const origRefresh = refresh;
  refresh = () => {
    origRefresh();
    const s = buildState();
    const working = !!s.claude.working;
    const cursorOn = !!s.cursor.running;
    if (wasWorking && !working) setTimeout(usageTick, 3000);
    if (wasCursor && !cursorOn) setTimeout(() => cursorTick(false), 5000);
    wasWorking = working;
    wasCursor = cursorOn;
  };
  fetchClaudeUsage(true).then(refresh);
  setTimeout(() => cursorTick(true), 8000); // let VS Code finish starting first

  ctx.subscriptions.push(
    vscode.commands.registerCommand('agentPanel.refresh', () => { fetchClaudeUsage(true).then(refresh); cursorTick(true); }),
    vscode.commands.registerCommand('agentPanel.openCursorUsage', () => vscode.env.openExternal(vscode.Uri.parse('https://cursor.com/dashboard?tab=usage'))),
    vscode.commands.registerCommand('agentPanel.openClaudeUsage', () => vscode.env.openExternal(vscode.Uri.parse('https://claude.ai/settings/usage'))),
  );
  refresh();
}

function html(webview) {
  const nonce = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  return /* html */ `<!DOCTYPE html>
<html lang="tr"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<style>
  :root {
    --claude: #d97757; --claude-soft: rgba(217,119,87,.14);
    --cursor: #6c8cff; --cursor-soft: rgba(108,140,255,.14);
    --ok: #4cc38a; --warn: #f2b84b; --bad: #ef6461;
    --card: color-mix(in srgb, var(--vscode-foreground) 5%, transparent);
    --line: color-mix(in srgb, var(--vscode-foreground) 10%, transparent);
    --muted: var(--vscode-descriptionForeground);
  }
  * { box-sizing: border-box; }
  body { padding: 10px 12px 24px; color: var(--vscode-foreground); font-family: var(--vscode-font-family); font-size: 12px; }
  h2 { font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); font-weight: 600; margin: 18px 2px 8px; display: flex; justify-content: space-between; align-items: center; }
  h2 .link { text-transform: none; letter-spacing: 0; font-weight: 400; cursor: pointer; color: var(--vscode-textLink-foreground); }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 12px; }

  /* Agents */
  .agents { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .agent { position: relative; border-radius: 16px; padding: 12px 10px 10px; text-align: center; border: 1px solid var(--line); background: var(--card); transition: background .3s, border-color .3s; overflow: hidden; }
  .agent.claude.on { background: var(--claude-soft); border-color: color-mix(in srgb, var(--claude) 55%, transparent); }
  .agent.cursor.on { background: var(--cursor-soft); border-color: color-mix(in srgb, var(--cursor) 55%, transparent); }
  .face { width: 46px; height: 46px; margin: 0 auto 6px; border-radius: 50%; display: grid; place-items: center; font-size: 22px; position: relative; color: white; }
  .claude .face { background: var(--claude); }
  .cursor .face { background: var(--cursor); }
  .agent:not(.on) .face { filter: saturate(.35) brightness(.9); }
  .on .face::after { content: ''; position: absolute; inset: -5px; border-radius: 50%; border: 2px solid currentColor; opacity: .0; animation: ping 1.6s ease-out infinite; }
  .claude.on .face::after { color: var(--claude); }
  .cursor.on .face::after { color: var(--cursor); }
  @keyframes ping { 0% { transform: scale(.85); opacity: .9; } 100% { transform: scale(1.35); opacity: 0; } }
  .on .face span { animation: bob 1.2s ease-in-out infinite; display: inline-block; }
  @keyframes bob { 50% { transform: translateY(-2px) rotate(-6deg); } }
  .name { font-weight: 700; font-size: 13px; }
  .state { color: var(--muted); font-size: 11px; margin-top: 2px; }
  .on .state { color: var(--vscode-foreground); font-weight: 600; }
  .dots::after { content: ''; animation: dots 1.4s steps(4) infinite; }
  @keyframes dots { 0% { content: ''; } 25% { content: '.'; } 50% { content: '..'; } 75% { content: '...'; } }
  .task { margin-top: 8px; font-size: 11px; line-height: 1.35; color: var(--vscode-foreground); opacity: .9; text-align: left; background: color-mix(in srgb, var(--vscode-editor-background) 60%, transparent); border-radius: 8px; padding: 6px 8px; display: none; word-break: break-word; }
  .on .task { display: block; }
  .chip { display: inline-block; font-size: 10px; padding: 1px 7px; border-radius: 999px; background: var(--line); color: var(--vscode-foreground); margin-top: 6px; }
  .timer { font-variant-numeric: tabular-nums; }

  /* Gauges */
  .gauges { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .gauge { text-align: center; }
  .ring { width: 92px; height: 92px; margin: 2px auto 4px; position: relative; }
  .ring svg { transform: rotate(-90deg); }
  .ring .val { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; gap: 1px; font-size: 20px; font-weight: 800; font-variant-numeric: tabular-nums; }
  .ring .val small { font-size: 11px; font-weight: 600; opacity: .7; margin-top: 6px; }
  .ring circle { fill: none; stroke-width: 9; }
  .ring .bg { stroke: var(--line); }
  .ring .fg { stroke-linecap: round; transition: stroke-dasharray .8s cubic-bezier(.2,.8,.2,1), stroke .4s; }
  .glabel { font-weight: 700; }
  .reset { color: var(--muted); font-size: 11px; margin-top: 2px; }
  .empty { color: var(--muted); text-align: center; padding: 10px 6px; line-height: 1.5; }
  .meta { color: var(--muted); font-size: 10.5px; text-align: center; margin-top: 8px; }

  /* Cursor stats */
  .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; text-align: center; }
  .stat b { display: block; font-size: 17px; font-variant-numeric: tabular-nums; }
  .stat span { color: var(--muted); font-size: 10.5px; }
  .models { margin-top: 10px; display: flex; flex-wrap: wrap; gap: 4px; justify-content: center; }
  .models .chip { margin: 0; background: var(--cursor-soft); }
  .cu { display: grid; grid-template-columns: 92px 1fr; gap: 12px; align-items: center; }
  .bars { display: flex; flex-direction: column; gap: 7px; min-width: 0; }
  .bar .bl { display: flex; justify-content: space-between; font-size: 11px; margin-bottom: 3px; }
  .bar .bl span:last-child { color: var(--muted); font-variant-numeric: tabular-nums; }
  .track { height: 6px; border-radius: 99px; background: var(--line); overflow: hidden; }
  .fill { height: 100%; border-radius: 99px; transition: width .8s cubic-bezier(.2,.8,.2,1); }
  .sep { border: 0; border-top: 1px dashed var(--line); margin: 12px 0 10px; }
  .today { font-size: 10.5px; color: var(--muted); text-align: center; margin-bottom: 6px; letter-spacing: .04em; text-transform: uppercase; }
  .btn { display: block; width: 100%; margin-top: 10px; padding: 6px; border-radius: 8px; border: 1px solid var(--line); background: transparent; color: var(--vscode-textLink-foreground); cursor: pointer; font: inherit; }
  .btn:hover { background: var(--card); }

  /* History */
  .hist { display: flex; flex-direction: column; gap: 2px; }
  .row { display: grid; grid-template-columns: 22px 1fr auto; gap: 8px; align-items: center; padding: 6px 6px; border-radius: 8px; }
  .row:hover { background: var(--card); }
  .dot { width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; font-size: 11px; color: white; }
  .dot.claude { background: var(--claude); }
  .dot.cursor { background: var(--cursor); }
  .rtask { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .rsub { color: var(--muted); font-size: 10.5px; }
  .rright { color: var(--muted); font-size: 10.5px; text-align: right; white-space: nowrap; }
  .fail { color: var(--bad); }
</style></head>
<body>
  <h2>Şu an</h2>
  <div class="agents">
    <div class="agent claude" id="aClaude">
      <div class="face"><span>✳</span></div>
      <div class="name">Claude</div>
      <div class="state" id="sClaude">Dinleniyor 💤</div>
      <div class="task" id="tClaude"></div>
    </div>
    <div class="agent cursor" id="aCursor">
      <div class="face"><span>▲</span></div>
      <div class="name">Cursor</div>
      <div class="state" id="sCursor">Dinleniyor 💤</div>
      <div class="task" id="tCursor"></div>
    </div>
  </div>

  <h2>Claude limitleri <span class="link" data-url="https://claude.ai/settings/usage">ayrıntı ↗</span></h2>
  <div class="card" id="limits"></div>

  <h2>Cursor limitleri <span class="link" data-url="https://cursor.com/dashboard?tab=usage">panel ↗</span></h2>
  <div class="card" id="cursorStats"></div>

  <h2>Son görevler</h2>
  <div class="hist" id="hist"></div>

<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  let S = null;
  const $ = (id) => document.getElementById(id);
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-url]');
    if (t) vscode.postMessage({ type: 'open', url: t.dataset.url });
  });

  function dur(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
    if (h) return h + 'sa ' + m + 'dk';
    if (m) return m + 'dk ' + String(ss).padStart(2, '0') + 'sn';
    return ss + 'sn';
  }
  function untilText(ts) {
    if (!ts) return '';
    const ms = ts - Date.now();
    if (ms <= 0) return 'sıfırlandı';
    const d = Math.floor(ms / 86400e3), h = Math.floor((ms % 86400e3) / 3600e3), m = Math.floor((ms % 3600e3) / 60e3);
    if (d) return d + 'g ' + h + 'sa sonra sıfırlanır';
    if (h) return h + 'sa ' + m + 'dk sonra sıfırlanır';
    return m + 'dk sonra sıfırlanır';
  }
  function ago(ts) {
    const ms = Date.now() - ts;
    if (ms < 60e3) return 'az önce';
    if (ms < 3600e3) return Math.floor(ms / 60e3) + 'dk önce';
    if (ms < 86400e3) return Math.floor(ms / 3600e3) + 'sa önce';
    return Math.floor(ms / 86400e3) + 'g önce';
  }
  function fmtTok(n) { return n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n); }
  function color(p) { return p < 60 ? 'var(--ok)' : p < 85 ? 'var(--warn)' : 'var(--bad)'; }

  function ring(pct) {
    const r = 38, c = 2 * Math.PI * r, p = Math.max(0, Math.min(100, pct));
    const wrap = el('div', 'ring');
    wrap.innerHTML = '<svg width="92" height="92" viewBox="0 0 92 92"><circle class="bg" cx="46" cy="46" r="' + r + '"/>' +
      '<circle class="fg" cx="46" cy="46" r="' + r + '" stroke="' + color(p) + '" stroke-dasharray="' + (c * p / 100).toFixed(1) + ' ' + c.toFixed(1) + '"/></svg>';
    const v = el('div', 'val'); v.innerHTML = Math.round(p) + '<small>%</small>';
    wrap.appendChild(v);
    return wrap;
  }

  function renderAgents() {
    const cw = S.claude.working, cr = S.cursor.running;
    $('aClaude').classList.toggle('on', !!cw);
    $('aCursor').classList.toggle('on', !!cr);
    const sc = $('sClaude'), tc = $('tClaude'), sk = $('sCursor'), tk = $('tCursor');
    if (cw) {
      sc.innerHTML = ''; sc.appendChild(el('span', 'dots', 'Çalışıyor')); sc.appendChild(el('span', 'timer', ' · ' + dur(Date.now() - cw.since)));
      tc.textContent = cw.task || 'Bir görev üzerinde';
      if (S.claude.workingCount > 1) tc.textContent += '  (+' + (S.claude.workingCount - 1) + ' oturum)';
    } else { sc.textContent = 'Dinleniyor 💤'; tc.textContent = ''; }
    if (cr) {
      sk.innerHTML = ''; sk.appendChild(el('span', 'dots', 'Çalışıyor')); sk.appendChild(el('span', 'timer', ' · ' + dur(Date.now() - cr.since)));
      tk.textContent = cr.task;
      tk.appendChild(document.createElement('br'));
      tk.appendChild(el('span', 'chip', cr.model + (cr.mode === 'ask' ? ' · soru' : '')));
      if (S.cursor.runningCount > 1) tk.appendChild(el('span', 'chip', '+' + (S.cursor.runningCount - 1) + ' iş'));
    } else { sk.textContent = 'Dinleniyor 💤'; tk.textContent = ''; }
  }

  function renderLimits() {
    const box = $('limits'); box.innerHTML = '';
    const L = S.limits;
    if (!L || (!L.fiveHour && !L.sevenDay)) {
      box.appendChild(el('div', 'empty', S.limitsError ? 'Limitler alınamadı: ' + S.limitsError : 'Limitler yükleniyor… ✨'));
      return;
    }
    const g = el('div', 'gauges');
    for (const [label, w] of [['5 saatlik', L.fiveHour], ['Haftalık', L.sevenDay]]) {
      const c = el('div', 'gauge');
      if (w) { c.appendChild(ring(w.used)); c.appendChild(el('div', 'glabel', label)); c.appendChild(el('div', 'reset', untilText(w.resetsAt))); }
      else { c.appendChild(el('div', 'empty', label + ': veri yok')); }
      g.appendChild(c);
    }
    box.appendChild(g);
    const bits = [];
    if (L.plan) bits.push(L.plan.charAt(0).toUpperCase() + L.plan.slice(1) + ' plan');
    bits.push('güncellendi: ' + ago(L.updatedAt));
    box.appendChild(el('div', 'meta', bits.join(' · ')));
    if (S.limitsError) box.appendChild(el('div', 'meta fail', S.limitsError));
  }

  function renderCursor() {
    const box = $('cursorStats'); box.innerHTML = '';
    const U = S.cursorUsage;
    if (U && U.rows && U.rows.length) {
      const main = U.rows.find((r) => !r.sub && typeof r.percent === 'number' && r.used === undefined) || U.rows[0];
      const cu = el('div', 'cu');
      const left = el('div', 'gauge');
      left.appendChild(ring(main.percent || 0));
      left.appendChild(el('div', 'glabel', main.name === 'Included' ? 'Aylık dahil' : main.name));
      cu.appendChild(left);
      const bars = el('div', 'bars');
      for (const r of U.rows) {
        if (r === main) continue;
        const b = el('div', 'bar');
        const bl = el('div', 'bl');
        const label = r.name === 'On-Demand' ? 'Ekstra harcama' : r.name;
        bl.appendChild(el('span', '', (r.sub ? '↳ ' : '') + label));
        bl.appendChild(el('span', '', r.used !== undefined ? '$' + r.used + ' / $' + r.limit : Math.round(r.percent || 0) + '%'));
        b.appendChild(bl);
        const tr = el('div', 'track'); const f = el('div', 'fill');
        f.style.width = Math.max(2, Math.min(100, r.percent || 0)) + '%';
        f.style.background = r.used !== undefined ? 'var(--cursor)' : color(r.percent || 0);
        tr.appendChild(f); b.appendChild(tr); bars.appendChild(b);
      }
      cu.appendChild(bars);
      box.appendChild(cu);
      const bits = [];
      if (U.plan) bits.push(U.plan + ' plan');
      if (U.resets) bits.push(U.resets + ' sıfırlanır');
      if (U.updatedAt) bits.push('güncellendi: ' + ago(U.updatedAt));
      box.appendChild(el('div', 'meta', bits.join(' · ')));
      if (S.cursorUsageLoading) box.appendChild(el('div', 'meta', 'Yenileniyor…'));
      else if (U.ok === false && U.error) box.appendChild(el('div', 'meta fail', 'Son yenileme başarısız: ' + U.error));
    } else {
      box.appendChild(el('div', 'empty', S.cursorUsageLoading ? 'Cursor limitleri okunuyor… ⏳' : (U && U.error ? 'Cursor limitleri alınamadı: ' + U.error : 'Cursor limitleri birazdan gelecek ⏳')));
    }
    box.appendChild(el('hr', 'sep'));
    box.appendChild(el('div', 'today', 'Bugün benim Cursor\\'a verdiklerim'));
    const T = S.cursorToday;
    if (!T.calls) {
      box.appendChild(el('div', 'empty', 'Henüz iş verilmedi 🚀'));
    } else {
      const st = el('div', 'stats');
      for (const [v, l] of [[T.calls, 'görev'], [fmtTok(T.tokensIn), 'girdi token'], [fmtTok(T.tokensOut), 'çıktı token']]) {
        const s = el('div', 'stat'); s.appendChild(el('b', '', String(v))); s.appendChild(el('span', '', l)); st.appendChild(s);
      }
      box.appendChild(st);
      const m = el('div', 'models');
      for (const [name, n] of Object.entries(T.byModel).sort((a, b) => b[1] - a[1])) m.appendChild(el('span', 'chip', name + ' ×' + n));
      box.appendChild(m);
      if (T.failed) box.appendChild(el('div', 'meta fail', T.failed + ' görev başarısız oldu'));
    }
    const b = el('button', 'btn', 'Cursor kullanım sayfasını aç ↗'); b.dataset.url = 'https://cursor.com/dashboard?tab=usage';
    box.appendChild(b);
  }

  function renderHistory() {
    const box = $('hist'); box.innerHTML = '';
    if (!S.recent.length) { box.appendChild(el('div', 'empty', 'Görevler bittikçe burada listelenecek.')); return; }
    for (const h of S.recent) {
      const r = el('div', 'row');
      r.appendChild(el('div', 'dot ' + h.agent, h.agent === 'claude' ? '✳' : '▲'));
      const mid = el('div', ''); mid.style.minWidth = '0';
      const t = el('div', 'rtask' + (h.ok === false ? ' fail' : ''), (h.ok === false ? '✕ ' : '') + (h.task || '—')); t.title = h.task || '';
      mid.appendChild(t);
      const sub = [h.agent === 'claude' ? 'Claude' : h.model];
      if (h.tokens) sub.push(fmtTok((h.tokens.input || 0) + (h.tokens.output || 0)) + ' token');
      mid.appendChild(el('div', 'rsub', sub.join(' · ')));
      r.appendChild(mid);
      const right = el('div', 'rright'); right.appendChild(el('div', '', ago(h.at))); right.appendChild(el('div', '', dur(h.durationMs || 0)));
      r.appendChild(right);
      box.appendChild(r);
    }
  }

  function render() { if (!S) return; renderAgents(); renderLimits(); renderCursor(); renderHistory(); }
  window.addEventListener('message', (e) => { if (e.data.type === 'state') { S = e.data.state; render(); } });
  setInterval(() => { if (S) { renderAgents(); } }, 1000);
  setInterval(() => { if (S) { renderLimits(); renderHistory(); } }, 30000);
  vscode.postMessage({ type: 'ready' });
</script>
</body></html>`;
}

function deactivate() {}
module.exports = { activate, deactivate };
