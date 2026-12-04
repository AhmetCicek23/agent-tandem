#!/usr/bin/env node
// agent-tandem installer.
// 1. Copies the helper scripts to ~/.claude/agent-panel/
// 2. Registers Claude Code hooks (and a statusLine, only if you have none) in ~/.claude/settings.json (backed up first)
// 3. With --skill, installs the cursor-delegate skill to ~/.claude/skills/
// The VS Code extension itself is installed from the .vsix (see README).
const fs = require('fs');
const path = require('path');
const os = require('os');

const home = os.homedir();
const claudeDir = path.join(home, '.claude');
const target = path.join(claudeDir, 'agent-panel');
const settingsFile = path.join(claudeDir, 'settings.json');
const withSkill = process.argv.includes('--skill');

fs.mkdirSync(target, { recursive: true });
for (const f of fs.readdirSync(path.join(__dirname, 'scripts'))) {
  fs.copyFileSync(path.join(__dirname, 'scripts', f), path.join(target, f));
}
console.log(`✓ Scripts copied to ${target}`);

const slash = (p) => p.replace(/\\/g, '/');
const cmd = (file, arg = '') => `node "${slash(path.join(target, file))}"${arg ? ' ' + arg : ''}`;

let settings = {};
if (fs.existsSync(settingsFile)) {
  const raw = fs.readFileSync(settingsFile, 'utf8').replace(/^﻿/, '');
  settings = JSON.parse(raw);
  const backup = `${settingsFile}.bak-agent-tandem`;
  fs.copyFileSync(settingsFile, backup);
  console.log(`✓ Backed up settings to ${backup}`);
}

settings.hooks = settings.hooks || {};
const addHook = (event, command) => {
  const list = (settings.hooks[event] = settings.hooks[event] || []);
  if (JSON.stringify(list).includes('agent-panel/hook.js')) return false;
  list.push({ hooks: [{ type: 'command', command, timeout: 5 }] });
  return true;
};
const added = [addHook('UserPromptSubmit', cmd('hook.js', 'start')), addHook('Stop', cmd('hook.js', 'stop'))];
console.log(added.some(Boolean) ? '✓ Hooks registered (UserPromptSubmit, Stop)' : '• Hooks already registered');

if (!settings.statusLine) {
  settings.statusLine = { type: 'command', command: cmd('statusline.js'), refreshInterval: 60 };
  console.log('✓ statusLine registered');
} else if (!JSON.stringify(settings.statusLine).includes('agent-panel/statusline.js')) {
  console.log('• You already have a statusLine; left it alone (the panel reads limits from the API anyway).');
}

fs.mkdirSync(claudeDir, { recursive: true });
fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2) + '\n');

if (withSkill) {
  const skillDir = path.join(claudeDir, 'skills', 'cursor-delegate');
  fs.mkdirSync(skillDir, { recursive: true });
  fs.copyFileSync(path.join(__dirname, 'skill', 'cursor-delegate', 'SKILL.md'), path.join(skillDir, 'SKILL.md'));
  console.log(`✓ Skill installed to ${skillDir}`);
}

console.log('\nNext: build and install the extension →  npx @vscode/vsce package  &&  code --install-extension agent-tandem-*.vsix');
