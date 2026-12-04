// Runs cursor-agent headless and reports it to the Agent Panel.
// Usage: node cursor-run.js --model <id> --workspace <dir> [--ask] [--title "short label"] < prompt.txt
// The prompt is read from stdin. Prints Cursor's answer text; exits non-zero on failure.
const { spawn } = require('child_process');
const path = require('path');
const os = require('os');
const { updateActivity, appendHistory, readStdin, short } = require('./common');

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const model = opt('--model', 'composer-2.5-fast');
const workspace = path.resolve(opt('--workspace', process.cwd()));
const ask = args.includes('--ask');
const prompt = readStdin();
if (!prompt.trim()) { console.error('cursor-run: prompt boş (stdin)'); process.exit(2); }
const title = opt('--title', short(prompt, 80));

const runId = `${Date.now()}-${process.pid}`;
const started = Date.now();
const setCursor = (fn) => { try { updateActivity((a) => { a.cursor.runs = a.cursor.runs || {}; fn(a.cursor.runs); }); } catch { /* ignore */ } };
setCursor((runs) => {
  for (const [k, r] of Object.entries(runs)) if (Date.now() - r.since > 2 * 3600e3) delete runs[k]; // stale
  runs[runId] = { model, task: title, workspace, mode: ask ? 'ask' : 'edit', since: started };
});

const ps1 = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'cursor-agent', 'cursor-agent.ps1');
const cliArgs = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1,
  '-p', '--trust', '--model', model, '--workspace', workspace, '--output-format', 'json',
  ...(ask ? ['--mode', 'ask'] : ['--force'])];

const child = spawn('powershell.exe', cliArgs, { cwd: workspace, windowsHide: true });
let out = '';
let err = '';
child.stdout.on('data', (d) => { out += d; });
child.stderr.on('data', (d) => { err += d; });
child.stdin.end(prompt);

child.on('close', (code) => {
  let result = null;
  for (const line of out.trim().split('\n').reverse()) {
    try { const j = JSON.parse(line); if (j.type === 'result') { result = j; break; } } catch { /* not json */ }
  }
  const ok = code === 0 && result && !result.is_error;
  const u = (result && result.usage) || {};
  appendHistory({
    agent: 'cursor', model, task: title, workspace, ok,
    durationMs: Date.now() - started,
    tokens: { input: u.inputTokens || 0, output: u.outputTokens || 0, cacheRead: u.cacheReadTokens || 0, reasoning: u.reasoningTokens || 0 },
    at: Date.now(),
  });
  setCursor((runs) => { delete runs[runId]; });

  if (result && typeof result.result === 'string') process.stdout.write(result.result + '\n');
  else process.stdout.write(out);
  if (!ok) { if (err) process.stderr.write(err); process.exit(code || 1); }
});
