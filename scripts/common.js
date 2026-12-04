// Shared helpers for the Agent Panel scripts. State lives next to this file.
const fs = require('fs');
const path = require('path');

const DIR = __dirname;
const ACTIVITY = path.join(DIR, 'activity.json');
const LIMITS = path.join(DIR, 'claude-limits.json');
const HISTORY = path.join(DIR, 'history.jsonl');

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

// Atomic write so the extension never reads a half-written file.
function writeJson(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
  fs.renameSync(tmp, file);
}

function updateActivity(mutator) {
  const a = readJson(ACTIVITY, {});
  a.claude = a.claude || {};
  a.cursor = a.cursor || {};
  mutator(a);
  a.updatedAt = Date.now();
  writeJson(ACTIVITY, a);
}

function appendHistory(entry) {
  fs.appendFileSync(HISTORY, JSON.stringify(entry) + '\n');
  // Keep the log small.
  try {
    const lines = fs.readFileSync(HISTORY, 'utf8').trim().split('\n');
    if (lines.length > 300) fs.writeFileSync(HISTORY, lines.slice(-200).join('\n') + '\n');
  } catch { /* ignore */ }
}

function readStdin() {
  try { return fs.readFileSync(0, 'utf8'); } catch { return ''; }
}

function short(text, n = 90) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

module.exports = { DIR, ACTIVITY, LIMITS, HISTORY, readJson, writeJson, updateActivity, appendHistory, readStdin, short };
