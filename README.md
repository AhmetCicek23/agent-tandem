<p align="center">
  <img src="media/logo.png" width="96" alt="Agent Tandem logo">
</p>

<h1 align="center">Agent Tandem</h1>

<p align="center">
  <b>Claude Code and Cursor, riding together.</b><br>
  A VS Code sidebar that shows both agents' plan limits and which agent is working at any moment,<br>
  plus a skill that sends small jobs to Cursor so your Claude Code budget goes to the hard parts.
</p>

<p align="center">
  <img src="docs/panel.png" width="340" alt="Agent Tandem panel: Claude and Cursor cards, limit rings, recent tasks">
</p>

## Why

If you pay for both Claude Code and Cursor, you probably want to:

- **Spend tokens where they matter.** Claude Code plans, debugs and reviews. Cursor's cheaper models handle the bulk reading and mechanical edits.
- **Know your headroom** on both plans without opening two dashboards.
- **See who is doing what** while work is delegated in the background.

Agent Tandem does all three from one sidebar.

## What you get

| | |
|---|---|
| **Now** | Live cards for Claude and Cursor. A card lights up while that agent works and shows the task, the elapsed time and the Cursor model in use. |
| **Claude limits** | 5-hour and weekly usage rings with reset countdowns. Refreshed every 5 minutes and right after each Claude turn. |
| **Cursor limits** | Monthly included usage, Auto/API split and on-demand spend (`$used / $limit`), as shown by Cursor's own `/usage` screen. Refreshed every 15 minutes and after each delegated task. |
| **Today** | How many tasks were delegated to Cursor, input/output tokens and models used. |
| **Recent tasks** | A unified timeline of both agents with duration and token counts. |
| **Status bar** | `✨ Claude çalışıyor`, `🚀 Cursor · composer-2.5-fast`, or your 5-hour usage when both are idle. |

## How it works

```
Claude Code ──hooks──────────────► hook.js ─────────┐
            ──statusLine (CLI)───► statusline.js ───┤
                                                    ├─► ~/.claude/agent-panel/*.json ──► VS Code panel
Claude Code ──skill: cursor-delegate► cursor-run.js ┤        (fs.watch)
                                    └─► cursor-agent -p (headless)
cursor_usage.py ─► cursor-agent /usage (pseudo-terminal) ─┘
```

- **Claude activity** comes from `UserPromptSubmit` and `Stop` hooks.
- **Claude limits** are read with Claude Code's own OAuth token from `~/.claude/.credentials.json`, sent only to `api.anthropic.com`. The token is read, never refreshed or written. (The VS Code Claude extension does not run `statusLine`, so the API is the reliable source. In the terminal CLI, `statusline.js` writes the same data.)
- **Cursor limits.** Cursor binds its tokens to the app (DPoP), so there is no direct API call. `cursor_usage.py` opens the official `cursor-agent` CLI in a hidden pseudo-terminal, types `/usage` and parses the screen. No model is called, so it costs no tokens and takes about 10 seconds.
- **Cursor tasks** run through `cursor-run.js`, which wraps `cursor-agent -p --output-format json`, marks the panel busy and records duration and tokens.

Nothing is sent anywhere else. There is no telemetry.

## Requirements

- **VS Code** 1.90+ with the Claude Code extension, signed in with a Claude **Pro/Max** subscription (API-key users have no plan limits to show)
- **Node.js** 22+
- **Cursor CLI** (`cursor-agent`), logged in (`cursor-agent login`)
- **[uv](https://docs.astral.sh/uv/)**, used to run the Cursor usage reader with `pywinpty` on demand
- **Windows.** The Cursor usage reader uses `pywinpty`. Everything else is cross-platform; PRs for a macOS/Linux reader (`pexpect`) are welcome.

## Install

```bash
git clone https://github.com/AhmetCicek23/agent-tandem.git
cd agent-tandem

# 1. Copy the helper scripts and register the Claude Code hooks (backs up settings.json first)
node install.js --skill        # leave out --skill if you don't want the cursor-delegate skill

# 2. Install the VS Code extension: download agent-tandem-0.2.0.vsix from Releases, or build it yourself
npx --yes @vscode/vsce package
code --install-extension agent-tandem-0.2.0.vsix
```

A prebuilt `.vsix` is attached to every [release](https://github.com/AhmetCicek23/agent-tandem/releases).

Reload VS Code (**Developer: Reload Window**) and click the two-faces icon in the activity bar.

> **Tip:** on machines where Cursor is installed, `code` may open Cursor instead of VS Code. Use VS Code's own CLI, e.g. `"%LOCALAPPDATA%\Programs\Microsoft VS Code\bin\code.cmd"`.

## The `cursor-delegate` skill

`skill/cursor-delegate/SKILL.md` teaches Claude Code when and how to hand work to Cursor:

| Job | Who | Cursor model |
|---|---|---|
| Codebase exploration ("where is X handled?") | Cursor, read-only | `composer-2.5-fast` |
| Mechanical edits: rename, format, boilerplate, simple tests | Cursor | `composer-2.5-fast` |
| Small, well-located fixes; 1–3 file features | Cursor | `claude-sonnet-5-5-medium` |
| Big features | Claude plans, Cursor implements step by step | `claude-sonnet-5-5-high` |
| Planning, root-cause debugging, review, git/PR | Claude Code | — |

Claude reviews each result cheaply: `git diff --stat` first, then only the risky hunks. The skill text is in Turkish, and Claude Code follows it in any language. Model names change often, so check `cursor-agent --list-models` and edit the table.

## Uninstall

1. Uninstall the extension from VS Code.
2. Remove the `agent-panel` entries from `~/.claude/settings.json`, or restore `settings.json.bak-agent-tandem`.
3. Delete `~/.claude/agent-panel/` and, if installed, `~/.claude/skills/cursor-delegate/`.

## Caveats

- This is an **unofficial** project, not affiliated with Anthropic or Anysphere (Cursor).
- It relies on an undocumented Anthropic usage endpoint and on the layout of Cursor's `/usage` screen. Either may change without notice. When a read fails, the panel keeps the last known numbers and shows the error.
- The panel UI is in Turkish. Translations are welcome.

---

## Türkçe

**Agent Tandem**, Claude Code ve Cursor'u birlikte kullananlar için bir VS Code kenar panelidir:

- **Şu an:** Hangi ajanın çalıştığını, görevini, süresini ve kullandığı Cursor modelini gösterir.
- **Claude limitleri:** 5 saatlik ve haftalık kullanım yüzdeleri, sıfırlanmaya kalan süre.
- **Cursor limitleri:** Aylık dahil kullanım, Auto/API dağılımı ve ekstra harcama.
- **Bugün ve son görevler:** Cursor'a verilen işler, token'lar ve iki ajanın görev geçmişi.

Kurulum için yukarıdaki **Install** adımlarını izleyin. `cursor-delegate` skill'i küçük işleri Cursor'a verir; böylece Claude Code token'larınız plan, hata ayıklama ve kontrol gibi zor işlere kalır.

## License

[MIT](LICENSE)
