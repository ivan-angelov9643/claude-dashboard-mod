# Roadmap

## 1. Done in agent-dashboard

- Agents pane (`/dash-agents`): one row per agent with state, cost, tokens, sparkline and elapsed time; click a row for its task, current step and last tool call.
- Agent counts and cost in the band; `/dash` settings with presets and alert toggles.
- Alerts for replies, finished, failed, waiting, stuck and stopped agents.
- `agent_progress` tool, with the instruction added to each subagent's task prompt.
- "ask to stop" sends the agent a message.
- One module draws every surface from `e.surface`: a round box in the terminal, a mono-face glass card on desktop.
- The cache countdown reads the expiry the engine reports.
- Price tests (`hooks/lib/price.test.ts`).

Open:

- ■ hard stop: run notes/stop-spike-plan.md. Until it is done, a foreground agent cannot be stopped.
- Roll the agents' cost into the prompt that spawned them, shown separately from the main thread (`main $0.12 + agents $0.40`).
- A finished-agent summary: what it returned, how many tokens the report was, and what it cost against what it reported.
- Count the agents' weekly-limit share under the project and show it apart from the main thread in `/weekly`.

## 2. More surfaces

Built and tried on Claude Desktop only.

- **Terminal**: check every row draws in the terminal tables (`Box` width in percent, hover cards and `Button` may differ); add a text fallback for the segmented bar (for example a row of coloured block characters).
- **Claude Desktop**: check long project names, narrow windows and dark/light themes; consider a side widget for the weekly split.
- **VS Code and cloud (web/mobile) sessions**: check which events and `$.session.usage()` figures exist there; note that the weekly ledger file path only exists on the machine running the session, so use the plugin store there.

## 3. Accuracy

- Haiku 5.5 has a higher price tier above 100k prompt tokens; fast mode has its own rates; neither is modelled yet.
- Load prices from a small JSON file next to the module so they can be updated without editing code.
- Split the tool-result estimate by real result sizes where the tool result text is available, instead of dividing evenly.

## 4. Packaging

- Add `.claude-plugin/marketplace.json` so `/plugin install` works from this repository.
- Add a plugin icon and a short screenshot to the README.
- Add tests for the weekly ledger maths (the price maths is covered by `claude plugin test`).

## 4. Light theme: choosing it

The light palette is built and tested (`hooks/lib/palette.ts`); nothing selects it yet, so the mod is dark. The call is `setScheme('light')`, made from inside the hooks module: the engine loads the plugin's own copy of the palette, so a call from outside (a test, another plugin) does not reach it. Options, cheapest first:

- **Manual setting.** An `appearance` choice (Auto / Dark / Light) on the `/dash` Behavior tab, kept in the settings store with the rest; `normalizeSettings` defaults it to Auto. Always works and needs no detection, so it is the base the others sit on.
- **Follow Claude Code's theme.** `$.config.list()` returns the `/config` rows, including `theme`; a value starting `light` means light. The effortless mod does this: it reads the row at most every 4 seconds while drawing, and redraws with `$.ui.invalidate('ui.render')` when it flips. Open question: when the row is the "match the system" choice it may hold `auto` and not the resolved mode, which would read as dark on a light system; check what it holds, and fall back to the manual setting for that value.
- **Theme keys.** A `Text` colour may be a theme key (`success`, `error`, `warning`, `inactive`, `claude`, ...), which follows the person's theme with no detection. It could take the state colours and the muted greys, but it cannot reach the SVG bars (raw hex in the source), the glass card ground or the model and effort colours, and it gives up the mod's own palette: a hybrid at best.
- **Not available:** the engine has no "current colour scheme" getter, and a plugin cannot query the terminal's background (OSC 11) or read the OS setting. `$.theme.set({ overrideColorScheme })` paints the app's theme, and is no way to read it.

Suggested shape: Auto by default (the config row, re-read on draw), with Dark and Light to pin it; a toast-free redraw on change; the settings pane's preview draws in the chosen set.
