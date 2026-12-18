# Dashboard

A mod for Claude Code that shows what a conversation costs, right above the prompt box. Plugin id: `dashboard`.

It makes no model calls and spends no tokens: every figure comes from the usage numbers Claude Code already receives.

## What it shows

Above the prompt, the band has rows of widgets. The **Full** preset shows:

| Row | Widgets |
|---|---|
| 1 | cache timer · cache price · context · model |
| 2 | agent counts and cost (click to open the Agents pane) · day cost |
| 3 | last prompt · project folder |

A ⚙ at the end of the first line opens the layout editor.

- **Cache timer**: `🔥 4:12/1h` (time left on the cache, and its TTL) or `🧊 cold`. Click it to show the hint line.
- **Cache price**: warm `$0.82 → $0.02` (a re-write now against a cached read); cold `$0.82/206k · new chat $0.20/50k`.
- **Context**: `🧠 206k/400k` and a bar, coloured by level.
- **Model**: `✨ Opus 5.5 High`. Effort is shown in full. It appears after the first reply once the mod has loaded.
- **Agent counts**: `🤖 3▶ 1! 1✓ 1✗ · 💰 $0.41 · 82k` (running, waiting, done, failed; cost and tokens of this chat's agents). Hidden when there are no recent agents.
- **Last prompt**: `🔁 6 · 💬 3.2k · 🔧 41k · 💰 $0.21` (model steps, output tokens, tokens tools returned, cost).
- **Project**: `📁 <folder>`, a link to open the folder.
- **Hint**: `session $4.10 · cache saved $1.20`, shown on a click of the cache timer, or always when placed in a line.
- **Weekly**: `📅 Fri 16:00 42%` (the weekday and time the limit resets) and a bar, in the context's style and level colours. Subscription accounts only (the limit comes from the plan's rate limits); on API-key or gateway use it is hidden, and the day cost covers it. Off in every preset.
- **Day cost**: `💰 $39.60/$49`, what the AI gateway has billed today across all your sessions, with a bar like the context's, in the same level colours (green under 60% of the daily cap, yellow from 60%, orange from 80%, red from 90%). With no cap, just the green amount. Drawn only when `ANTHROPIC_BASE_URL` points at the gateway (port 4000); the gateway is asked at most once a minute. On in Full (second row), off in Compact and Minimal.

**Presets**: Full (above), Compact (rows 1 and 2), Minimal (cache timer, context, agents), and Custom. Any edit switches to Custom. The choice is kept across sessions.

**Under every tool call**: `tokens: call 412 · result 3.1k · ≈$0.014`.

**`/weekly`**: the weekly limit split by project, by `Model / Effort`, and by day (last 14 days). On the desktop, hover the weekly bar for each project's share and today's share.

**`/dash-agents`** opens the Agents pane: a header with counts and total cost, filters (All, Running, Failed, Finished), a sort (started, cost, tokens, elapsed), and a tree of agents with their model, effort, progress, tokens, cost and a sparkline. Click a row to expand its task, current step, last tool call and latest answer. Rows keep their columns when the pane is narrow. Agents are grouped under the prompt that started them; a group stays while any agent in it runs and for 5 minutes after its last one ends, then folds into "earlier prompts". Groups that ended over 12 hours ago are removed, checked at most once every 12 hours and only when you use the chat (session start, a prompt, opening the pane).

**`/dash`** opens the settings: band widgets and their order, the fields shown per agent row, progress scope, and alert toggles.

**Alerts** appear as toasts, with a short sound for the important ones (the chat's own reply has a fuller chime, agents a short ding; on Windows they play through PowerShell):

- main chat replied (chime);
- agent finished or failed (ding);
- agent needs permission or input (ding; it names the tool that asked);
- agent stuck: no new step for 90 seconds (no ding);
- all agents done (ding);
- agent stopped (no ding).

Each alert can be turned off in `/dash`.

**Progress**: the mod registers an `agent_progress({ done, total, step })` tool. Each subagent's task prompt asks it to call the tool after every plan step, so the agent's bar shows `n/m`. Without reports, a running agent shows an animated sweep. The progress scope setting can leave out quick agent types such as `Explore`.

The main chat is asked the same, for plans of three or more steps, and the **plan bar** draws them: a line of its own above the band, a third of the width for `📋 n/m` and the bar, the rest for the step. It is off by default; switch it on in the `/dash` Band tab, where it is a chip in a frame of its own (on/off only, it has no place to move). It shows while a plan runs, stays 5 minutes after the last step, and a new prompt clears it; an unfinished plan also leaves 30 minutes after its last report. The request to the chat is only added to the system prompt while the bar is on.

**Stopping**: there is no hard stop yet. The dim **■** button sends the agent a message asking it to stop and report what it has. It is offered for running background agents and teammates. Foreground agents and chat sessions cannot be stopped from the dashboard.

## Theme and the light colours

Every colour comes from one file, `hooks/lib/palette.ts`, which holds two sets: **dark** (the original look, and the default) and **light**. The light set keeps each colour's hue and deepens it (Tailwind 600-700 steps) so text reads at 4.5:1 or better on a white page and on the pale glass card, meter fills and borders at 3:1; the card turns near white and the empty bar track a light grey. `hooks/lib/palette.test.ts` checks every pair, and no other source file may hold a colour literal.

**Choosing it**: `/dash`, Band tab, **Theme** (desktop app only; the terminal has **Position** instead): *Match Claude Code* (the default), *Dark* or *Light*. Like the other choices there it is a draft until Save, and the pane draws in the chosen colours at once.

- *Match Claude Code* reads the `theme` row of `/config` (at most every 4 seconds while drawing): a name starting `light` (`light`, `light-ansi`, `light-daltonized`) gives the light set, and when the theme changes the app redraws. Anything else is dark, including the `auto` ("match the system") choice if the row reports it as such: the engine has no call that says whether the system is light, so in that case pick *Light* here.
- Drawing code reads `pal()` from `hooks/lib/palette.ts`; `applyAppearance()` in `hooks/lib/appearance.ts` sets it at the start of each render (band, agents pane, settings pane).

## How the numbers are made

- Prices are API list prices per million tokens, with the per-model cache multipliers, copied from the public Anthropic pricing page (see `PRICES` in `hooks/lib/price.ts`). A model that is not in the table shows tokens only. **Prices change: check them before trusting a dollar figure.**
- On a subscription, dollars are an API-equivalent for comparison; the real cost is your usage limit.
- The cache countdown is the expiry the engine reports (`promptCache.expiresAt`); when the cache is not warm the timer reads cold. The lifetime used for the re-write price (5 minutes or 1 hour) is the engine's, else the last response's; until one has been seen it is assumed to be 1 hour.
- Per-tool figures are estimates: `call` is the step's output tokens split evenly between its tool calls, `result` is how much the context grew afterwards, split evenly.
- The weekly split charges the percentage points the weekly meter moved to whichever project was running when it moved. The meter has one decimal, so single steps are lumpy; totals add up. Usage from other devices or apps is charged to whoever is running (or shown as "Not tracked").

## Install

Install it like any mod from a GitHub repository:

```
/plugin install dashboard --marketplace ivan-angelov9643/claude-dashboard-mod
```

(This needs a `.claude-plugin/marketplace.json`, which this repo does not have yet: see [ROADMAP.md](ROADMAP.md).) To try it from a checkout, start Claude Code with `--plugin-dir <this folder>`.

## Options

Set in the config menu (`/config`):

| Option | Meaning |
|---|---|
| `ledgerFile` | Absolute path of a JSON file shared by all chats, so the weekly split adds up across them. Empty: the plugin store is used. |
| `projectsRoot` | Folder whose direct sub-folders are your projects. Empty: each project is named after the folder the chat runs in. |

## Status

Early. It was written and tried inside Claude Desktop only. Terminal, VS Code and cloud sessions are untested; see [ROADMAP.md](ROADMAP.md).

## License

MIT
