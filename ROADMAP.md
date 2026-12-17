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

## 4. Light theme

Done: the light palette (`hooks/lib/palette.ts`, contrast-tested), the `appearance` setting (Auto / Dark / Light, `/dash` Band tab) and `applyAppearance()` (`hooks/lib/appearance.ts`), which follows Claude Code's `theme` row on Auto and redraws when it flips.

Open:

- Check what the `theme` row holds when Claude Code is set to follow the system (`auto`?). If it never says which, Auto reads dark on a light system. The engine has no colour-scheme getter, and a plugin cannot query the terminal background (OSC 11) or the OS setting, so the fix would be a hint in the pane when the row is `auto`, or a second signal if one appears.
- The scheme is one global per hooks module, set at the start of each render. A settings pane previewing a draft that differs from the saved choice and the band drawing at the same moment can briefly use each other's set; both settle on the next draw.
- Theme keys (`success`, `error`, `warning`, `inactive`) follow the app's theme with no detection, but cannot reach the SVG bars, the glass card or the model and effort colours; left out for that reason.
- Check the light set by eye on the desktop app and a light terminal (long project names, the weekly slices), as section 2 says for the dark one.
