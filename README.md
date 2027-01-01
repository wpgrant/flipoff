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
- A first-run Display settings page, reopened from the bottom-left `M` button,
  with a shortcut and realtime settings panel (`K`)
- A calendar-style **Word of the Day** mode with a generated 100k-word
  dictionary list alongside the original **Flipboard**
- A **Weight** mode that charts a Home Assistant weight sensor over the last
  365 days, with Line, Weekly and Monthly views
- A **Real Time** clock mode with a painter working behind frosted glass
- A clean `js/core/` + `js/modes/` structure for adding more modes

Everything is still pure vanilla HTML/CSS/JS — no build tools, no npm, no
external dependencies.

## Quick Start

1. Clone the repo
2. `cp .env.example .env` and fill in `HA_URL` / `HA_TOKEN`
3. Run `docker compose up -d`
4. Open `http://localhost:8080` (or the host's address) on the display

Stop the website with `docker compose down`. The site files are mounted read-only
into the Nginx container, so changes are served without rebuilding an image.

```bash
# Alternatively, serve the static site locally without Docker:
python3 -m http.server 8080
# Then open http://localhost:8080
```

The Docker setup is the supported path because it provides the `/ha/` proxy
that keeps the Home Assistant token out of the browser. If you run the static
site without Docker, you need to provide your own reverse proxy for `/ha/`.

## Runtime Configuration

Runtime settings live in `runtime/config.js`. The file is loaded before the app
starts, so you can edit it per deployment without rebuilding anything. Its
values are the **defaults** offered by the settings page and its **Defaults**
button. The settings applied in the browser are saved separately in
`localStorage`.

```js
window.FLIPOFF_CONFIG = {
  startMode: 'flipboard',
  modeCycle: {
    modes: ['flipboard', 'wordoftheday', 'weight'],
    intervalSeconds: 30
  },
  wordOfTheDay: {
    wordle: false
  },
  weight: {
    proxyUrl: '/ha',
    entityId: '',
    source: 'auto',
    days: 365,
    refreshMinutes: 60,
    unit: 'lb',
    style: null,
    showNumbers: true,
    demo: false
  },
  realTime: {
    timeZone: ''
  }
};
```

- `modeCycle`: defaults for the settings page. `modes` lists which mode buttons
  start enabled and their rotation order; `intervalSeconds` sets the default
  delay between switches (minimum 5). Applying settings with two or more modes
  enabled starts cycling automatically; press `C` to toggle cycling at runtime.
- `startMode`: fallback default if `modeCycle.modes` is empty. A `?mode=` query
  parameter still deep-links to a specific mode.
- `wordOfTheDay.wordle`: default for the Wordle words setting.
- `weight.*`: default chart settings, including `showNumbers` for absolute
  weight values. Home Assistant credentials come from `.env` (`HA_URL`,
  `HA_TOKEN`), not this file. Remove `proxyUrl` to show demo data.
  See [Home Assistant Integration](#home-assistant-integration).
- `realTime.timeZone`: optional IANA time zone for the Real Time clock, such as
  `'Europe/Amsterdam'`. Leave empty to use the display's local time.

Edit these values to change the defaults, then click **Defaults** in the
settings page and **Apply**. Saved browser settings are stored under
`flipoff.settings.v1`; clear that key to see the first-run setup again.

In Docker, `runtime/config.js` is part of the read-only site mount, so edit it
on the host and reload the page. For multiple environments, keep a separate
copy of this file or mount a per-environment version over it.

## Modes and Display Settings

The first time the page is opened (before any settings have been applied), a
**Display settings** page is shown. It walks through:

1. **Modes** — toggle each display mode on or off. At least one must stay on.
   If two or more are on, the display cycles through them automatically.
2. **Cycle interval** — the number of seconds between mode switches.
3. **Mode settings** — a tab for each enabled mode with that mode's options.
4. **Defaults / Apply** — **Defaults** reloads the values from
   `runtime/config.js`; **Apply** saves and starts the selected modes.

After that, the **M** button in the bottom-left corner reopens the same settings
page prefilled with the current choices. Applying again updates the running
display. The `K` button and `K` key still open the shortcut panel with realtime
mode toggles such as `W`, `N` and `L`/`G`/`V`/`S`.

### Lazy Mode Loading

Modes are loaded on demand. The settings page only uses lightweight metadata
from `js/modes/index.js` (names, descriptions and settings schemas), so browsing
mode tabs never downloads a mode's JavaScript or CSS. A mode is fetched the
first time it is actually started. Starting with only Flipboard enabled means
the other modes—including the large Word of the Day dictionary—are never
fetched. Loaded modes stay cached for the rest of the session.

A loading overlay is shown while a mode is loading and reports failures with a
Reload option, so a slow or broken mode never leaves a blank screen.

### Automatic Mode Cycling

Enable two or more modes in the settings page and they cycle in the order shown
on the tabs. The interval comes from the **Cycle interval** field (the default
comes from `runtime/config.js`):

```js
modeCycle: {
  modes: ['flipboard', 'wordoftheday', 'weight'],
  intervalSeconds: 30
}
```

Press `C` to start or stop cycling at runtime. The shortcut panel shows the
current state as `ON` or `OFF`. Modes that are not registered are skipped.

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
it is enabled. Set it in the **Word of the Day** settings tab. Pressing `W`
toggles it in realtime and saves the change so the settings tab stays in sync.
The shortcut panel shows the current state as `ON` or `OFF`. The default comes
from `runtime/config.js`.

### Weight

A large-type body-weight dashboard. It opens on realistic demo data until a
Home Assistant entity is configured, so every view can be previewed
immediately.

Three views are built in:

| View | Range | Look |
|------|-------|------|
| Line | Last 365 days | Glowing area line with high/low/average guides and a selected-day tooltip |
| Weekly | Last 6 months | Calendar grid with weeks as columns, weekdays as rows, and the weight printed in each day box |
| Monthly | Last 6 months | One month per row, day-of-month across, with the weight printed in each day box |

The calendar views use the same color ramp: cool blue for the lowest weights,
warm red for the highest. The 365-day line is the full-year trend; both
calendar views zoom to the last six months of the fetched range so there is
room for the number in every box. The current weight, period change, low,
average and high in the header follow the active view's range. Arrow keys move
the selected day; the strip under the header shows that day's reading and its
change from the previous reading.

For the recorder retention window (about 10 days by default), the mode uses the
last raw measurement of each day. Older days use Home Assistant's daily
statistics, since the raw measurements are no longer retained.

Press `N` to hide absolute weight values. While hidden, the header shows the
distance below the period maximum instead of the current weight, the
low/average/high stats are hidden, and chart labels, cell values and tooltips
omit numbers. The selected-day strip still shows the change from the previous
reading and the selected day's distance from the period maximum. Click or hover
a day box in the Weekly and Monthly views to inspect it. The color and trend
views remain.

| Key | Action |
|-----|--------|
| `Arrow Right` | Next day |
| `Arrow Left` | Previous day |
| `L` | Line (365 days) |
| `G` | Weekly (6-month grid) |
| `V` | Monthly (6-month rows) |
| `S` | Cycle view |
| `N` | Show or hide weight numbers |
| `R` | Refresh data now |
| `T` | Jump to today |

The startup view and number visibility can be set in the **Weight** settings
tab; pressing `L`/`G`/`V`/`S` or `N` in the mode also updates the saved
settings. Set defaults in `runtime/config.js` (`weight.style`: `'line'` = Line,
`'grid'` = Weekly, `'months'` = Monthly; `weight.showNumbers`: `true`/`false`).
The other Weight tab options—entity ID, proxy URL, source, days, refresh
minutes, fallback unit and demo data—are saved with the rest of the display
settings too. Link straight to the mode with `?mode=weight`.

### Real Time

An original animated homage to Maarten Baas's Schiphol clock: a painter in blue
overalls works behind frosted glass. Every minute he wipes the old minute hand
away with a cloth in one hand and paints the new one with a brush in the other;
on the hour he also replaces the hour hand. The minute hand reaches much farther
than the hour hand, so he leans and stretches across the glass to wipe and paint
its full length. The strokes are hand-painted rather
than ruled: each hand takes one to three thick brush passes, leaving uneven
edges, varying pressure, dry-brush gaps, wipe smears and stray bristles. Once
painted it stays however it landed.

After each drawing he takes a break before the next minute, doing a random one
to four slower routines in a shuffled daily order, spaced out across the minute
with pauses between them: stepping aside and staring at the clock, sitting on a
stool and standing up again, ducking out of sight and returning, stretching,
pacing back and forth, scratching his head, tripping and recovering, yawning,
waving, shrugging, dusting himself off, or checking his wrist. Between routines
he simply stops wherever he is—often off to one side and with a hand on his
hip. Only the final routine returns him to the ready spot for the next painting.
The painted hands always follow the current time, with the hour hand redrawn at
each hour like the installation.

The mode is entirely procedural Canvas artwork — no video or external assets.
It uses local time by default; set the time zone in the **Real Time** settings
tab, or set `realTime.timeZone` in `runtime/config.js` as the default, or
deep-link with `?mode=realtime`. The animation respects `prefers-reduced-motion`
(the hands still update every minute, but the painter stays in his ready pose).
There are no mode-specific shortcuts; `K` lists the global shortcuts.

## Home Assistant Integration

The Weight mode reads **long-term statistics** from Home Assistant and enriches
the recent recorder retention window with raw history, so recent days use the
last measurement. Older days use the daily statistics summary, since raw
measurements are no longer retained. This matters for a 365-day chart: the
recorder keeps raw state history for about 10 days by default, while long-term
statistics are retained indefinitely. The sensor needs a `state_class` such as
`measurement` (most smart scales have one). If statistics are unavailable, the
mode falls back to raw history for the recent window.

Statistics are fetched with the `recorder.get_statistics` service call over
REST, the same data the Energy dashboard uses. The daily mean is used only as
a fallback when the last-state value is unavailable.

All Home Assistant traffic goes through the same-origin `/ha/` reverse proxy.
nginx injects the access token from the `HA_TOKEN` environment variable, so the
token is never written into `runtime/config.js` or any other file under the web
root.

### Configure

1. In Home Assistant, create a long-lived access token from your user profile.
2. On the machine running FlipOff, copy the example env file:
   ```bash
   cp .env.example .env
   ```
3. Fill in `.env`:
   ```bash
   HA_URL=https://host.docker.internal:8123
   HA_TOKEN=your-long-lived-token
   ```
   `HA_URL` is the Home Assistant base URL only: no trailing slash, no `/api`,
   and no dashboard path.
   If Home Assistant is another container on the same host, prefer an internal
   address instead of the public URL:
   `http://host.docker.internal:8123` if port 8123 is published on the host
   (compose already adds the `host-gateway` mapping), or the container name
   (`http://homeassistant:8123`) if both containers share a Docker network.
4. Set the weight entity in `runtime/config.js`:
   ```js
   weight: {
     proxyUrl: '/ha',
     entityId: 'sensor.scale_weight',
     source: 'auto'
   }
   ```
5. Recreate the container so the environment and nginx template take effect:
   ```bash
   docker compose up -d --force-recreate
   ```
6. Hard-reload the page.

`compose.yaml` passes `HA_URL` and `HA_TOKEN` into the nginx container and
mounts `nginx/default.conf.template` over the default site config. At startup,
the nginx entrypoint substitutes those variables and writes the real proxy
config to `/etc/nginx/conf.d/default.conf`, which is outside the web root.

### Security notes

- `.env` is gitignored, and nginx denies dotfiles, so it cannot be fetched at
  `/.env`.
- The proxy only allows the three endpoints the mode uses: the statistics
  service, a single entity's current state, and recent history. All other
  Home Assistant API paths are blocked.
- `runtime/config.js` is public. The app explicitly ignores any `url` or
  `token` properties there; credentials belong in `.env`.
- The browser only calls `/ha/api/...`. It never sends an Authorization header,
  so the token does not appear in JavaScript, dev tools, or page source.
- Anyone with access to `docker inspect`, `docker compose config`, or the host
  environment can read the token. For stronger isolation, use Docker secrets or
  an external secret store and adapt the nginx template.
- If the container cannot resolve `HA_URL` (for example an mDNS `.local` name),
  use the host's IP address instead.
- If you previously put a token in `runtime/config.js`, remove it and rotate
  the token in Home Assistant, since that file is public.
- Because requests are same-origin, the direct-connection CORS issues and
  mixed-content restrictions no longer apply.

### Notes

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
| `C` | Toggle automatic mode cycling |
| `Escape` | Exit fullscreen / close panels or settings |

The **K** button (or the `K` key) shows the shortcuts for the active mode plus
the global shortcuts. Mode-specific shortcuts live with their mode, so the panel
only lists what is currently available. Every row in the panel is a button, so
you can click or tap it to run that action. The bottom-left **M** button opens
the Display settings page; the `M` key remains the mute shortcut.

On touch screens, swipes behave like the arrow keys: left/right move between
items, up picks a random word in Word of the Day, and down returns to today's
word.

## File Structure

```
flipoff/
  index.html                   — Single-page app
  compose.yaml                 — Docker Compose service (HA env + nginx template)
  .env.example                 — Example HA_URL / HA_TOKEN; copy to .env
  nginx/
    default.conf.template      — nginx site config with the /ha/ proxy
  README-orig.md               — Original FlipOff README
  runtime/
    config.js                  — Runtime configuration (never put tokens here)
  css/
    reset.css                  — CSS reset
    layout.css                 — Page layout
    board.css                  — Split-flap board container and accent bars
    tile.css                   — Tile styling and 3D flip animation
    ui.css                     — Shortcut panel, mode controls and toast
    settings.css               — First-run / M-button Display settings page
    responsive.css             — Media queries for all screen sizes
    modes/
      wordoftheday.css         — Calendar/dictionary layout for Word of the Day
      weight.css               — Weight dashboard, charts and heatmaps
      realtime.css             — Real Time clock mode
  js/
    main.js                    — Entry point: wires modes, keyboard and UI
    core/
      Board.js                 — Shared split-flap grid renderer
      Tile.js                  — Individual tile animation logic
      SoundEngine.js           — Audio playback with Web Audio API
      KeyboardController.js    — Global + active-mode shortcut dispatch
      ModeManager.js           — On-demand mode loading, switching and persistence
      ShortcutsUI.js           — Bottom-left shortcut panel and settings button
      SettingsUI.js            — First-run / M-button Display settings page
      settings.js              — Saved settings, config-backed defaults and validation
      SwipeController.js       — Touch swipe navigation
      runtime.js               — Reads and normalizes window.FLIPOFF_CONFIG defaults
      viewport.js              — Viewport-height fallback for browsers without dvh
      config.js                — Shared grid size, timing and color settings
      toast.js                 — Small status messages
      flapAudio.js             — Embedded audio data (base64)
    modes/
      index.js                 — Mode metadata and lazy loaders (add modes here)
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
      realtime/
        RealTimeMode.js        — Live clock timer, mode lifecycle and time zone
        ClockScene.js          — Canvas frosted-glass scene and performer routines
        paintedHands.js        — Hand-painted stroke geometry, wiping and smears
        clockTime.js           — Local/zoned time helpers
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
6. Register a lazy definition for it in `js/modes/index.js` with its `id`,
   `label`, `description`, a `settings` schema (optional) and a `load()`
   function that loads its CSS and imports the mode class. Settings fields are
   lightweight metadata (`key`, `label`, `type`, and `default(config)`), so the
   settings page can render them without downloading the mode.
7. Read mode settings with `getModeSettings(modeId)` from `js/core/settings.js`
   and persist realtime toggles with `updateModeSetting(modeId, key, value)`.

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
