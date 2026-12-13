# FlipOff. — Modes Edition

A fork of the original **FlipOff** split-flap display that adds a mode system.
The classic flip-board is still here, joined by a dictionary-style Word of the
Day view and a Home Assistant body-weight chart.

The original project README is preserved in [`README-orig.md`](README-orig.md).

![FlipOff Screenshot](screenshot.png)

## About This Fork

The original FlipOff turns a TV or monitor into a retro split-flap display. This
fork keeps that experience and adds:

- A small mode system with a shared board area
- Mode-aware keyboard shortcuts
- A subtle bottom-left mode picker (`M`) and shortcut panel (`K`)
- A calendar-style **Word of the Day** mode with a generated 100k-word
  dictionary list alongside the original **Flipboard**
- A **Weight** mode that charts a Home Assistant weight sensor over the last
  365 days, with a shaded line and two 6-month calendar views
- A clean `js/core/` + `js/modes/` structure for adding more modes

Everything is still pure vanilla HTML/CSS/JS — no build tools, no npm, no
external dependencies.

## Quick Start

1. Clone the repo
2. Run `docker compose up -d`
3. Open `http://localhost:8080` (or the host's address) on the display

Stop the website with `docker compose down`. The site files are mounted read-only
into the Nginx container, so changes are served without rebuilding an image.

```bash
# Alternatively, serve locally without Docker:
python3 -m http.server 8080
# Then open http://localhost:8080
```

## Runtime Configuration

Runtime settings live in `runtime/config.js`. The file is loaded before the app
starts, so you can edit it per deployment without rebuilding anything.

```js
window.FLIPOFF_CONFIG = {
  startMode: 'flipboard',
  wordOfTheDay: {
    wordle: false
  },
  weight: {
    url: '',
    token: '',
    proxyUrl: '',
    entityId: '',
    source: 'auto',
    days: 365,
    refreshMinutes: 60,
    unit: 'lb',
    style: null,
    demo: false
  }
};
```

- `startMode`: `'flipboard'`, `'wordoftheday'` or `'weight'`. Remove it to
  restore the last selected mode.
- `wordOfTheDay.wordle`: `true` to start with 5-letter Wordle words, `false` to
  force them off. Remove it to use the saved in-app toggle.
- `weight.*`: Home Assistant connection and chart settings. Leave `url` and
  `entityId` empty to show demo data. See
  [Home Assistant Integration](#home-assistant-integration).

Values in this file take precedence over saved in-app choices. Remove a
property to let the display remember its own setting.

In Docker, `runtime/config.js` is part of the read-only site mount, so edit it
on the host and reload the page. For multiple environments, keep a separate
copy of this file or mount a per-environment version over it.

## Modes

Use the **M** button in the bottom-left corner to open the mode picker. The
selected mode is remembered in `localStorage`. `runtime/config.js` sets the
starting mode; remove `startMode` there to restore the last selected mode.

### Flipboard

The original split-flap quote display. Quotes advance automatically every five
minutes.

| Key | Action |
|-----|--------|
| `Enter` / `Space` / `Arrow Right` | Next message |
| `Arrow Left` | Previous message |

### Word of the Day

A calendar-style daily word card with the month, day, year, a large serif
headword, part of speech, and definition. The default word list contains over
100,000 entries generated from WordNet and GCIDE.

| Key | Action |
|-----|--------|
| `Arrow Right` | Next word |
| `Arrow Left` | Previous word |
| `Arrow Up` | Random word |
| `Arrow Down` / `T` | Today's word |
| `W` | Toggle Wordle words (5 letters only) |

When Wordle words is enabled, today's word, next/previous, and random all draw
only from 5-letter words. The card title changes to **Wordle of the Day** while
it is enabled. The shortcut panel shows the current state as `ON` or `OFF`, and
the preference is remembered in `localStorage`. `runtime/config.js` sets the
startup state; remove `wordOfTheDay.wordle` there to use the saved toggle.

### Weight

A large-type body-weight dashboard. It opens on realistic demo data until a
Home Assistant entity is configured, so every view can be previewed
immediately.

Three views are built in:

| View | Range | Look |
|------|-------|------|
| Shaded line | Last 365 days | Glowing area line with high/low/average guides and a selected-day tooltip |
| Months across | Last 6 months | Calendar grid with weeks as columns, weekdays as rows, and the weight printed in each day box |
| Months down | Last 6 months | One month per row, day-of-month across, with the weight printed in each day box |

The calendar views use the same color ramp: cool blue for the lowest weights,
warm red for the highest. The 365-day line is the full-year trend; both
calendar views zoom to the last six months of the fetched range so there is
room for the number in every box. The current weight, period change, low,
average and high in the header follow the active view's range. Arrow keys move
the selected day; the strip under the header shows that day's reading and its
change from the previous reading.

| Key | Action |
|-----|--------|
| `Arrow Right` | Next day |
| `Arrow Left` | Previous day |
| `L` | Shaded line (365 days) |
| `G` | Months across (6-month grid) |
| `V` | Months down (6-month rows) |
| `S` | Cycle all three views |
| `R` | Refresh data now |
| `T` | Jump to today |

The chosen view is remembered in `localStorage`. Set `weight.style` in
`runtime/config.js` to override it (`'line'`, `'grid'` or `'months'`), or link
straight to the mode with `?mode=weight`.

## Home Assistant Integration

The Weight mode reads **long-term statistics** (daily means) from Home
Assistant. This matters for a 365-day chart: the recorder keeps raw state
history for about 10 days by default, while long-term statistics are retained
indefinitely. The sensor needs a `state_class` such as `measurement` (most
smart scales have one). If statistics are unavailable, the mode falls back to
raw history for the recent window.

Statistics are fetched with the `recorder.get_statistics` service call over
REST, the same data the Energy dashboard uses. A direct setup can also fall
back to the WebSocket statistics API.

### Option A: Direct connection

1. In Home Assistant, create a long-lived access token from your user profile.
2. Set `weight.url`, `weight.token` and `weight.entityId` in
   `runtime/config.js`.
3. Leave `weight.source` as `'auto'`, or force `'statistics'`.

The token is sent by the browser, so keep the display on a trusted network and
never commit a real token to a public repository.

### Option B: Reverse proxy (recommended)

Put Home Assistant behind the same origin as FlipOff and inject the token on
the server. For nginx, proxy `/ha/` and add the token:

```nginx
location /ha/ {
    proxy_pass http://homeassistant.local:8123/;
    proxy_set_header Authorization "Bearer YOUR_LONG_LIVED_TOKEN";
    proxy_set_header Host $host;
}
```

Then configure only the proxy path and entity:

```js
weight: {
  proxyUrl: '/ha',
  entityId: 'sensor.scale_weight'
}
```

The browser never sees the token, and same-origin requests avoid CORS. The
proxy must forward POST requests and the `Authorization` header. With the
bundled `nginx:alpine` container, add this `location` to the nginx config (or
mount a custom config over the default).

### Notes

- **CORS**: Direct requests need Home Assistant to allow the display's origin
  (`cors_allowed_origins`). The proxy path avoids this.
- **Mixed content**: If the display is served over HTTPS, Home Assistant must
  also be HTTPS (or behind the HTTPS proxy). Browsers block HTTP requests from
  HTTPS pages.
- **Units**: the unit comes from the entity's current state; `weight.unit` is
  only a fallback.
- **Refresh**: `weight.refreshMinutes` controls re-fetching (default 60).
- **Range**: `weight.days` accepts 30–1825 days.
- **Demo mode**: `weight.demo: true` forces the generated demo series even when
  Home Assistant is configured.

## Keyboard Shortcuts

These global shortcuts work in every mode:

| Key | Action |
|-----|--------|
| `K` | Toggle the shortcut panel |
| `F` | Toggle fullscreen |
| `M` | Toggle mute |
| `Escape` | Exit fullscreen / close panels |

The **K** button (or the `K` key) shows the shortcuts for the active mode plus
the global shortcuts. Mode-specific shortcuts live with their mode, so the panel
only lists what is currently available. Every row in the panel is a button, so
you can click or tap it to run that action.

On touch screens, swipes behave like the arrow keys: left/right move between
items, up picks a random word in Word of the Day, and down returns to today's
word.

## File Structure

```
flipoff/
  index.html                   — Single-page app
  compose.yaml                 — Docker Compose service
  README-orig.md               — Original FlipOff README
  runtime/
    config.js                  — Runtime configuration (edit per deployment)
  css/
    reset.css                  — CSS reset
    layout.css                 — Page layout
    board.css                  — Split-flap board container and accent bars
    tile.css                   — Tile styling and 3D flip animation
    ui.css                     — Shortcut panel, mode picker and toast
    responsive.css             — Media queries for all screen sizes
    modes/
      wordoftheday.css         — Calendar/dictionary layout for Word of the Day
      weight.css               — Weight dashboard, charts and heatmaps
  js/
    main.js                    — Entry point: wires modes, keyboard and UI
    core/
      Board.js                 — Shared split-flap grid renderer
      Tile.js                  — Individual tile animation logic
      SoundEngine.js           — Audio playback with Web Audio API
      KeyboardController.js    — Global + active-mode shortcut dispatch
      ModeManager.js           — Mode registry, switching and persistence
      ShortcutsUI.js           — Bottom-left shortcut panel and mode picker
      SwipeController.js       — Touch swipe navigation
      runtime.js               — Reads window.FLIPOFF_CONFIG
      config.js                — Shared grid size, timing and color settings
      toast.js                 — Small status messages
      flapAudio.js             — Embedded audio data (base64)
    modes/
      index.js                 — Mode registry (add new modes here)
      Mode.js                  — Base class and mode contract
      flipboard/
        FlipboardMode.js       — Quote rotation and flipboard shortcuts
        quotes.js              — Quote content
      wordoftheday/
        WordOfTheDayMode.js    — Daily word selection and calendar view
        words.js               — Generated list with 101k definitions (default)
        words-light.js         — Curated 30-word list (alternative)
        words_dictionary.json  — Raw 370k-word source list
      weight/
        WeightMode.js          — Header, chart styles and selected-day interaction
        weightData.js          — Home Assistant statistics/history and demo data
  scripts/
    build-word-list.py         — Generates words.js from words_dictionary.json
```

## Building a Word List with `dict`

`js/modes/wordoftheday/words.js` is generated from
`js/modes/wordoftheday/words_dictionary.json` using the Linux `dict` client.
The script queries WordNet first (clean part-of-speech markers and concise
definitions) and falls back to GCIDE. Words missing from both are skipped.
Cross-references like "See Abnet" are resolved automatically, and malformed
dictionary artifacts are discarded.

```bash
# Try 100 random words and inspect the result without touching words.js
./scripts/build-word-list.py --sample 100 --seed 42 \
  --output /tmp/words-preview.js

# Generate words.js from the full dictionary
./scripts/build-word-list.py

# Keep only display-friendly lengths
./scripts/build-word-list.py --min-length 5 --max-length 12
```

Lookups are cached in `scripts/.dict-cache.jsonl`, so a long run can be stopped
and resumed. Cache records are versioned per source, so only entries affected by
a parser change are queried again. Failed lookups are retried and never cached
as missing definitions. Run `./scripts/build-word-list.py --help` for every
option.

The checked-in list was generated from all 367,515 candidate words:

- **101,218 entries** with definitions
- 46,595 from WordNet and 54,623 from GCIDE
- 55 characters average definition length
- roughly 12 MB as a JavaScript module

Most misses are inflections or very obscure terms that neither dictionary
contains. The mode uses `words.js` by default. For a much smaller hand-curated
list, switch the import in `WordOfTheDayMode.js` to `./words-light.js`.

## Adding a Mode

1. Create `js/modes/yourmode/YourMode.js` and extend `Mode`.
2. Set static `id`, `label` and `description` values.
3. Build your view in the constructor or `start()` using `this.container`.
   - Use the shared `Board` class for split-flap content (see `FlipboardMode`).
   - Or build custom DOM for a different presentation (see `WordOfTheDayMode`).
4. Implement `start()` and `stop()` for timers or other lifecycle work.
5. Add mode-specific shortcuts with the `shortcuts` getter. Each shortcut is
   `{ keys, label, hint, action }`.
6. Register the class in `js/modes/index.js`.

Global shortcuts stay in `KeyboardController.js`; mode shortcuts live with their
mode.

## Customization

- **Quotes**: edit `js/modes/flipboard/quotes.js`
- **Words**: `js/modes/wordoftheday/words.js` is the default generated list;
  `words-light.js` is a small hand-curated alternative. Regenerate the full list
  from `words_dictionary.json` with `scripts/build-word-list.py`.
- **Word of the Day styling**: edit `css/modes/wordoftheday.css`
- **Weight styling**: edit `css/modes/weight.css`; the demo series lives in
  `js/modes/weight/weightData.js`
- **Home Assistant**: configure `weight` in `runtime/config.js`
- **Grid size**: adjust `GRID_COLS` and `GRID_ROWS` in `js/core/config.js`
- **Timing**: tweak `SCRAMBLE_DURATION`, `STAGGER_DELAY`, `TOTAL_TRANSITION`, etc.
- **Colors**: modify `SCRAMBLE_COLORS` and `ACCENT_COLORS` in `js/core/config.js`

## Credits

This is a fork of the original **FlipOff** project. The original README is
included as `README-orig.md`.

## License

MIT — do whatever you want with it.
