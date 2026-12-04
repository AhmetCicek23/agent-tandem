// Claude Code statusLine command: saves the rate limits Claude Code passes in,
// then prints a short status line.
const { LIMITS, readStdin, writeJson } = require('./common');

let input = {};
try { input = JSON.parse(readStdin() || '{}'); } catch { /* ignore */ }

const rl = input.rate_limits || {};
const toEpoch = (v) => (typeof v === 'number' ? (v < 1e12 ? v * 1000 : v) : v ? Date.parse(v) : null);
const norm = (w) => (w && typeof w.used_percentage === 'number'
  ? { used: w.used_percentage, resetsAt: toEpoch(w.resets_at) }
  : null);

const data = {
  fiveHour: norm(rl.five_hour),
  sevenDay: norm(rl.seven_day),
  model: input.model && (input.model.display_name || input.model.id),
  contextUsed: input.context_window && input.context_window.used_percentage,
  sessionCostUsd: input.cost && input.cost.total_cost_usd,
  updatedAt: Date.now(),
};

if (data.fiveHour || data.sevenDay) {
  try { writeJson(LIMITS, data); } catch { /* ignore */ }
}

const parts = [];
if (data.model) parts.push(data.model);
if (data.fiveHour) parts.push(`5s %${Math.round(data.fiveHour.used)}`);
if (data.sevenDay) parts.push(`7g %${Math.round(data.sevenDay.used)}`);
if (typeof data.contextUsed === 'number') parts.push(`bağlam %${Math.round(data.contextUsed)}`);
process.stdout.write(parts.join(' · '));
