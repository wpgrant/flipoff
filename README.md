# FlipOff. — Modes Edition

A fork of the original **FlipOff** split-flap display that adds a mode system.
The classic flip-board is still here, joined by a dictionary-style Word of the
Day view.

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

## Environment Variables (Docker)

The container can generate a small runtime config from optional environment
variables before Nginx starts. The script writes `runtime/config.js` into a
writable named volume, so the rest of the site can stay mounted read-only.

| Variable | Default | Description |
|----------|---------|-------------|
| `FLIPOFF_START_MODE` | `flipboard` | Starting display mode: `flipboard` or `wordoftheday`. Set to `wordoftheday`, or remove the variable to restore the last selected mode. |
| `FLIPOFF_WORD_OF_THE_DAY_WORDLE` | `false` | Set to `true` to start Word of the Day with 5-letter Wordle words, or `false` to force it off. Remove the variable to use the saved in-app toggle. |

```bash
# Start in Word of the Day with Wordle words enabled
FLIPOFF_START_MODE=wordoftheday \
FLIPOFF_WORD_OF_THE_DAY_WORDLE=true \
docker compose up -d
```

Or set them directly in `compose.yaml`:

```yaml
services:
  website:
    environment:
      FLIPOFF_START_MODE: "wordoftheday"
      FLIPOFF_WORD_OF_THE_DAY_WORDLE: "true"
```

These defaults are applied at every container start and take precedence over
saved in-app choices. To let the display keep its own mode or toggle between
visits, remove the corresponding `environment` line from `compose.yaml`.

For local development without Docker, edit `runtime/config.js` directly:

```js
window.FLIPOFF_CONFIG = {
  startMode: 'wordoftheday',
  wordOfTheDay: { wordle: true }
};
```

## Modes

Use the **M** button in the bottom-left corner to open the mode picker. The
selected mode is remembered in `localStorage`. The Docker compose file defaults
`FLIPOFF_START_MODE` to `flipboard`; set it to `wordoftheday`, or remove it to
restore the last selected mode. See
[Environment Variables (Docker)](#environment-variables-docker).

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
only from 5-letter words. The shortcut panel shows the current state as `ON` or
`OFF`, and the preference is remembered in `localStorage`. In Docker, the
compose file defaults `FLIPOFF_WORD_OF_THE_DAY_WORDLE` to `false`; set it to
`true` to enable Wordle words at startup. See
[Environment Variables (Docker)](#environment-variables-docker).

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
  compose.yaml                 — Docker Compose service and env example
  README-orig.md               — Original FlipOff README
  runtime/
    config.js                  — Default runtime config (generated in Docker)
  docker/
    40-runtime-config.sh       — Generates runtime/config.js from env vars
  css/
    reset.css                  — CSS reset
    layout.css                 — Page layout
    board.css                  — Split-flap board container and accent bars
    tile.css                   — Tile styling and 3D flip animation
    ui.css                     — Shortcut panel, mode picker and toast
    responsive.css             — Media queries for all screen sizes
    modes/
      wordoftheday.css         — Calendar/dictionary layout for Word of the Day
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
- **Grid size**: adjust `GRID_COLS` and `GRID_ROWS` in `js/core/config.js`
- **Timing**: tweak `SCRAMBLE_DURATION`, `STAGGER_DELAY`, `TOTAL_TRANSITION`, etc.
- **Colors**: modify `SCRAMBLE_COLORS` and `ACCENT_COLORS` in `js/core/config.js`

## Credits

This is a fork of the original **FlipOff** project. The original README is
included as `README-orig.md`.

## License

MIT — do whatever you want with it.
