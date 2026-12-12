# Roadmap

## 1. Sub-agent tracking (next)

Today the dashboard counts only the main conversation, and a sub-agent's steps are matched to tool calls but not shown. Goal: see what each sub-agent is actually doing.

- One row per running sub-agent: its type and description, model and effort, steps so far, tokens written, tokens its tools returned, list-price cost, and elapsed time.
- Its latest tool call and the arguments summary, so a stuck or looping agent is visible.
- Roll the sub-agents' cost into the prompt that spawned them, shown separately from the main thread (`main $0.12 + agents $0.40`).
- A finished-agent summary: what it returned, how many tokens the report was, and what it cost against what it reported.
- Count their weekly-limit share under the project and show it apart from the main thread in `/weekly`.
- Tools to build on: `agent.spawn`, `agent.report`, `$.agent.list()` (with `tokenCount`, `tokenSamples`, `lastRequest`), and `turn.step` events that already carry `agentId`.

## 2. More surfaces

Built and tried on Claude Desktop only.

- **Terminal**: check every row draws in the terminal tables (`Box` width in percent, hover cards and `Button` may differ); add a text fallback for the segmented bar (for example a row of coloured block characters).
- **Claude Desktop**: check long project names, narrow windows and dark/light themes; consider a side widget for the weekly split.
- **VS Code and cloud (web/mobile) sessions**: check which events and `$.session.usage()` figures exist there; note that the weekly ledger file path only exists on the machine running the session, so use the plugin store there.
- Draw per surface from `e.surface` so one module serves all of them.

## 3. Accuracy

- Read the exact cache expiry the engine reports instead of computing it from the request start.
- Haiku 5.5 has a higher price tier above 100k prompt tokens; fast mode has its own rates; neither is modelled yet.
- Load prices from a small JSON file next to the module so they can be updated without editing code.
- Split the tool-result estimate by real result sizes where the tool result text is available, instead of dividing evenly.

## 4. Packaging

- Add `.claude-plugin/marketplace.json` so `/plugin install` works from this repository.
- Add a plugin icon and a short screenshot to the README.
- Add tests (`*.test.ts`, run with `claude plugin test`) for the price and ledger maths.
