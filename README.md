# Claude dashboard

A mod for Claude Code that shows what a conversation costs, right above the prompt box. Plugin id: `usage-dashboard`.

It makes no model calls and spends no tokens: every figure comes from the usage numbers Claude Code already receives.

## What it shows

**Above the prompt**

```
Cache: 59m · $0.021 -> $0.82 (x40) for 206k
Last prompt: 6 steps · wrote 3.2k tokens (≈0.8k shown) · tools returned 41k · ≈$0.21 · Sonnet 5.5 / Medium
− Weekly 37.4%  [segmented bar, one colour per project]
```

- **Cache line**: time left on the prompt cache, the cost of the next message with a warm cache `->` the cost if the cache lapses, the ratio between them, and the context size. A cold cache shows `Cache: cold` and the re-write cost.
- **Last prompt line**: model steps, tokens the model wrote (and a rough count of those shown on screen), tokens tools returned to the model, the list-price cost of the whole prompt, and `Model / Effort`.
- **Weekly bar**: one bar for the weekly limit, cut into a coloured segment per project. Hover for a legend with each project's share and today's share. The `−` button hides it, `+` brings it back.

**Under every tool call**: `tokens: call 412 · result 3.1k · ≈$0.014`.

**`/weekly`**: the weekly limit split by project, by `Model / Effort`, and by day (last 14 days).

## How the numbers are made

- Prices are API list prices per million tokens, with the per-model cache multipliers, copied from the public Anthropic pricing page (see `PRICES` in `hooks/register.tsx`). A model that is not in the table shows tokens only. **Prices change: check them before trusting a dollar figure.**
- On a subscription, dollars are an API-equivalent for comparison; the real cost is your usage limit.
- The cache countdown counts from the start of the latest request. The cache lifetime (5 minutes or 1 hour) is read from the response; until one has been seen it is assumed to be 1 hour.
- Per-tool figures are estimates: `call` is the step's output tokens split evenly between its tool calls, `result` is how much the context grew afterwards, split evenly.
- The weekly split charges the percentage points the weekly meter moved to whichever project was running when it moved. The meter has one decimal, so single steps are lumpy; totals add up. Usage from other devices or apps is charged to whoever is running (or shown as "Not tracked").

## Install

Install it like any mod from a GitHub repository:

```
/plugin install usage-dashboard --marketplace ivan-angelov9643/claude-dashboard-mod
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
