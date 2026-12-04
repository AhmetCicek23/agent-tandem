// Claude Code hook: marks Claude as working/idle for the Agent Panel.
// Usage: node hook.js start|stop   (reads the hook JSON from stdin)
const { updateActivity, appendHistory, readStdin, short } = require('./common');

const mode = process.argv[2];
let input = {};
try { input = JSON.parse(readStdin() || '{}'); } catch { /* ignore */ }
const id = input.session_id || 'default';

try {
  updateActivity((a) => {
    const sessions = a.claude.sessions || {};
    // Drop sessions that have not reported in 6 hours (closed windows).
    for (const [k, s] of Object.entries(sessions)) {
      if (Date.now() - (s.at || 0) > 6 * 3600e3) delete sessions[k];
    }
    if (mode === 'start') {
      sessions[id] = { state: 'working', task: short(input.prompt), cwd: input.cwd, since: Date.now(), at: Date.now() };
    } else {
      const prev = sessions[id] || {};
      if (prev.state === 'working' && prev.task) {
        appendHistory({ agent: 'claude', task: prev.task, workspace: prev.cwd, ok: true, durationMs: Date.now() - prev.since, at: Date.now() });
      }
      sessions[id] = { ...prev, state: 'idle', at: Date.now(), lastTask: prev.task || prev.lastTask, task: undefined };
    }
    a.claude.sessions = sessions;
  });
} catch { /* never block Claude Code */ }
