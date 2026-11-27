# FlipOff.

**Turn any TV into a retro split-flap display.** The classic flip-board look, without the $3,500 hardware. And it's free.

![FlipOff Screenshot](screenshot.png)

## What is this?

FlipOff is a free, open-source web app that emulates a classic mechanical split-flap (flip-board) airport terminal display — the kind you'd see at train stations and airports. It runs full-screen in any browser, turning a TV or large monitor into a beautiful retro display.

No accounts. No subscriptions. No $199 fee. Just open `index.html` and go.

## Features

- Realistic split-flap animation with colorful scramble transitions
- Authentic mechanical clacking sound (recorded from a real split-flap display)
- Multiple display modes, switchable from the on-screen **Mode** button:
  - **Flipboard** — inspirational quotes rotate every five minutes
  - **Word of the Day** — a new word, part of speech and definition each day
- Fullscreen TV mode (press `F`)
- Mode-aware keyboard shortcuts, with a shortcut panel in the bottom-left
- Works offline — zero external dependencies
- Responsive from mobile to 4K displays
- Pure vanilla HTML/CSS/JS — no frameworks, no build tools, no npm

## Quick Start

1. Clone the repo
2. Run `docker compose up -d`
3. Open `http://localhost:8080` (or the host's address) on the photo frame

Stop the website with `docker compose down`. The site files are mounted read-only
into the Nginx container, so changes are served without rebuilding an image.

```bash
# Alternatively, serve locally without Docker:
python3 -m http.server 8080
# Then open http://localhost:8080
```

## Modes

Use the **Mode** button in the bottom-left corner to switch between modes. The
selected mode is remembered in `localStorage`.

### Flipboard

Shows quotes, advancing automatically every five minutes. Shortcuts:

| Key | Action |
|-----|--------|
| `Enter` / `Space` / `Arrow Right` | Next message |
| `Arrow Left` | Previous message |

### Word of the Day

Picks a word based on the current date. Shortcuts:

| Key | Action |
|-----|--------|
| `Arrow Right` | Next word |
| `Arrow Left` | Previous word |
| `T` | Jump back to today's word |

## Global Keyboard Shortcuts

These work in every mode:

| Key | Action |
|-----|--------|
| `F` | Toggle fullscreen |
| `M` | Toggle mute |
| `H` / `?` | Toggle the shortcut panel |
| `Escape` | Exit fullscreen / close panels |

Click the **?** button (or press `H`) at any time to see the shortcuts for the
current mode.

## How It Works

Each tile on the board is an independent element that can animate through a
scramble sequence (rapid random characters with colored backgrounds) before
settling on the final character. Only tiles whose content changes between
messages animate — just like a real mechanical board.

The sound is a single recorded audio clip of a real split-flap transition, played
once per message change to perfectly sync with the visual animation.

## File Structure

```
flipoff/
  index.html                 — Single-page app
  css/
    reset.css                — CSS reset
    layout.css               — Page layout
    board.css                — Board container and accent bars
    tile.css                 — Tile styling and 3D flip animation
    ui.css                   — Shortcut panel, mode picker and toast
    responsive.css           — Media queries for all screen sizes
  js/
    main.js                  — Entry point: wires board, modes and UI together
    core/
      Board.js               — Shared grid renderer and transition orchestration
      Tile.js                — Individual tile animation logic
      SoundEngine.js         — Audio playback with Web Audio API
      KeyboardController.js  — Global + active-mode shortcut dispatch
      ModeManager.js         — Mode registry, switching and persistence
      ShortcutsUI.js         — Bottom-left help and mode picker
      config.js              — Shared grid size, timing and color settings
      toast.js               — Small status messages
      wrap.js                — Text wrapping for board lines
      flapAudio.js           — Embedded audio data (base64)
    modes/
      index.js               — Mode registry (add new modes here)
      Mode.js                — Base class and mode contract
      flipboard/
        FlipboardMode.js     — Quote rotation and flipboard shortcuts
        quotes.js            — Quote content
      wordoftheday/
        WordOfTheDayMode.js  — Daily word selection and layout
        words.js             — Word list
```

## Adding a Mode

1. Create `js/modes/yourmode/YourMode.js` and extend `Mode`.
2. Set static `id`, `label` and `description` values.
3. Implement `start()` and `stop()`. Call `this.board.displayMessage(lines)` to
   draw a 6-line, 15-column frame.
4. Add mode-specific shortcuts with the `shortcuts` getter. Each shortcut is
   `{ keys, label, hint, action }`.
5. Register the class in `js/modes/index.js`.

Global shortcuts stay in `KeyboardController.js`; mode shortcuts live with their
mode, so each mode only advertises what it actually supports.

## Customization

- **Quotes**: edit `js/modes/flipboard/quotes.js`
- **Words**: edit `js/modes/wordoftheday/words.js`
- **Grid size**: adjust `GRID_COLS` and `GRID_ROWS` in `js/core/config.js`
- **Timing**: tweak `SCRAMBLE_DURATION`, `STAGGER_DELAY`, `TOTAL_TRANSITION`, etc.
- **Colors**: modify `SCRAMBLE_COLORS` and `ACCENT_COLORS` in `js/core/config.js`

## License

MIT — do whatever you want with it.
