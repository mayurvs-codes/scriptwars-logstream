# LogStream 50K (Lite) — Zero-Jank Virtualized Terminal

Script Wars 2026 · Task 04 · Pure vanilla HTML, CSS and JavaScript. No libraries.

**Live demo:** https://mayurvs-codes.github.io/scriptwars-logstream/  

**Screenshots:**

| Search with highlighted match (stream paused) | ERROR-only filter, scrolled up, Jump to Latest |
|---|---|
| ![Search](docs/search.png) | ![Filter](docs/filter-scrolled.png) |


## What it does
- Loads **50,000** logs at start, then streams **25 new logs per second**.
- `document.querySelectorAll('.log-row').length` is always **≤ 60** (about 35–40 in practice). The stats bar shows it live.
- Stats bar: Total Logs, Filtered Count, Active DOM Nodes, plus a Pause / Resume stream button.
- Sticky auto-scroll: follows new logs while you are at the bottom, stops the moment you scroll up, and shows **Jump to Latest (N new)**.
- Level filter (INFO, WARN, ERROR, DEBUG) applies to history and to incoming logs.
- Keyword search with highlighted matches, a match counter, and **Next / Previous** (also Enter / Shift+Enter) that jump the virtual viewport straight to the row.
- Optional: Regex mode with a clear error for invalid patterns (the previous search stays active).
- Memory is bounded: past 150,000 logs the oldest 50,000 are dropped.

## About `generator.js`
The brief mentions a "provided starter `generator.js`". This repo ships its own deterministic generator with that name: `LogGenerator.create(seed)` returns `initial(n, endTs)` and `batch(n, ts)`, each producing `{ id, ts, level, msg, lc }` (`lc` is the lower-cased message for fast search). To use a different generator, return the same shape from those two methods.

## Files
| File | Role |
|---|---|
| `generator.js` | Seeded fake log source |
| `core.js` | `getVisibleRange`, `makeMatcher`, `createStore` (level filter, search matches, trim). No DOM. |
| `app.js` | Row pool, rendering, streaming, scroll/pin logic, search, UI wiring |
| `test.js` | Node tests for `core.js` and the generator: `node test.js` |

## How virtualization works
- `#spacer` has height `filteredCount × 22px`, so the scrollbar is exact.
- `getVisibleRange(scrollTop, viewportHeight, 22, count, 5)` gives `start`, `end` and `offsetY`.
- Only that slice is drawn, inside `#rows`, moved with `translateY(offsetY)`.
- Rendering happens inside `requestAnimationFrame`, at most once per frame.
- Text is written with `textContent` and `createElement('mark')`, never `innerHTML`, so log text cannot inject markup.

## Answers to the questions

**Q1. How do you update `.log-row` elements on scroll? Pool or re-render? How do you guarantee never more than 60, even if I zoom out?**  
A **fixed pool of reusable nodes**. `render()` in `app.js` calls `ensurePool(n)` with `n = Math.min(MAX_ROWS, range.end - range.start)`, where `MAX_ROWS = 60`. Existing rows are reused: `fillRow` only rewrites a row's text when its log id (or the search version) changed.  
The cap holds in two ways. (1) The `Math.min(MAX_ROWS, …)` clamp is a hard limit in code. (2) `.viewport` has `max-height: calc(22px × 48)` in `style.css`, and zooming the browser changes CSS pixels per screen pixel, not that CSS limit, so the viewport never needs more than 48 visible rows + 10 overscan = 58. Zooming out therefore cannot add nodes.

**Q2. With 25 logs/sec arriving, how does your code tell me scrolling up from its own auto-scroll? And how does Next Match find `scrollTop` with a level filter on?**  
- **Own scroll vs user scroll:** every programmatic write goes through `setScrollTop(v)`, which stores `expectedTop = v` before assigning. In the `scroll` handler, an event whose `scrollTop` equals `expectedTop` is our echo and is ignored; anything else is the user. In addition, a `wheel` event with `deltaY < 0` (and ArrowUp / PageUp / Home) unpins immediately, before any scroll event. Reaching the bottom (within 3px) pins again.
- **Next Match with a filter:** the store keeps `matches[]`, a list of row positions **in the filtered list** (rebuilt on any filter or query change, extended on every append). `gotoMatch` takes `pos = matches[matchCursor]` and sets `scrollTop = pos × 22 − (viewportHeight − 22) / 2` to centre that row. Because positions are filtered positions and the spacer height uses the filtered count, the maths stays exact whatever level filter is active. The first press starts from the first visible row (`lowerBound(matches, firstVisible)`), not from the top.

## Run locally
Open `index.html`, or serve the folder: `python -m http.server 8000`.
