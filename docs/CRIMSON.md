# J.A.R.V.I.S Crimson Edition (0.8.0)

The crimson edition is a visual and interaction layer over the existing J.A.R.V.I.S app: a full-window launcher,
a black-and-crimson design system, on-screen ink annotation, an instant command grammar, and an audio-reactive core.
Nothing from the existing voice, memory, panel, overlay, or provider stack was removed.

## Design system

| Token | Value | Use |
| --- | --- | --- |
| `--bg` | `#080808` | page background |
| `--panel` | `#1a1a1a` | cards, surfaces |
| `--panel-2` | `#202020` | raised surfaces |
| `--accent` | `#dc143c` | primary crimson |
| `--accent-hi` | `#ff1744` | highlight / focus |
| `--ink` | `#f5f5f5` | primary text |
| `--ink-3` | `#9ca3af` | muted text |
| `--line` / `--line-hi` | `#242424` / `#323232` | hairline borders |
| `--ease` | `cubic-bezier(0.2, 0.8, 0.2, 1)` | one motion family |

- Typography: Inter (bundled with onboarding, no network fetch).
- Language: 90% dark minimalism, 10% HUD — thin crimson borders, soft red glows, dark glass gradients,
  12 px radii, a pulsing red core in the launcher.
- Everything is in `showcase/theme/crimson.css`, loaded last on the launcher, panel, onboarding and desktop
  overlay so it can re-point the blue literals in the stock stylesheets from one place. The CRT switch-on/off
  and LED-dither motion idiom from the panel is kept and extended; it is not replaced.
- `prefers-reduced-motion: reduce` disables non-essential animation and pins the ambient level to 0.

## Full app window

`showcase/tauri/src-tauri/src/main.rs` creates a standard resizable `main` window (1200 × 800, min 900 × 620)
loading `showcase/launcher/index.html` when the app starts:

- Centred, resizable, dark title bar, taskbar entry; opens on every plain launch.
- Closing the window hides it to the tray; the tray icon toggles it; a second launch (`Jarvis.lnk`) brings it back.
- The launcher's **Panel** and **Setup** links call the `open_panel` and `open_setup` commands, which open the
  existing floating panel (`roamies --panel`) and setup guide windows.
- `roamies --summon`, `--list`, `--ask`, `--talk` and the desktop overlay are unchanged.

## Launcher page

`showcase/launcher/index.html`, `launcher.css`, `launcher.js`:

- Top rail: core status dot, name, live state, clock, Panel / Setup links.
- HUD stage: concentric rings, arcs and a glowing crimson core driven by `--level` (idle breath or microphone RMS).
- Command bar (`Ctrl K` or `/` to focus, Enter to run) feeds `Roamie.commands.run`, with results in the activity feed.
- Tool row arms the ink layer: Pen, Arrow, Box, Circle, Highlight, Underline, Redact, Undo, Clear, Mic.

## On-screen ink and command grammar

Ported from [freefall](https://github.com/walidboulanouar/freefall) and
[opensky](https://github.com/saadkamal/opensky), reimplemented as dependency-free browser modules that follow the
existing `window.Roamie` IIFE pattern:

| Module | API | What it does |
| --- | --- | --- |
| `showcase/roamies/annotate.js` | `Roamie.annotate` | Full-viewport canvas ink layer: pen, arrow, box, ellipse, highlight, underline, redact, label. Click-through at rest, interactive while armed. Marks expire after 7 s (redactions 12 s); `undo`, `clear`, `Esc` clears. |
| `showcase/roamies/commands.js` | `Roamie.commands` | Local command grammar: `label`, `arrow`, `box`, `circle`, `highlight`, `underline`, `redact`, `pen`, `scroll down/up`, `open`, `press`, `click`, `type`, `screenshot`, `again`, `undo`, `clear`; 15 s follow-up window for "a little more" / "again"; unmatched or complex clauses fall through to the model. |
| `showcase/roamies/ambient.js` | `Roamie.ambient` | Writes `--level` on `:root` from a 4.2 s idle breath or an optional `getUserMedia` + `AnalyserNode` microphone RMS, with attack/release smoothing. |
| `showcase/roamies/sfx.js` | `Roamie.sfx` | Existing sound kit fixed to bind `window.Roamie` (was the stale `window.Jarvis` alias) and recoloured crimson. |

These modules are loaded in `launcher`, `panel`, `onboarding` and `desktop.html`, and `build.sh` copies
`../theme`, `../launcher`, `../panel`, `../onboarding` and `../roamies` into `dist/`.

## Verification

Headless Chrome + CDP exercised the launcher, panel, desktop overlay and onboarding pages:

- Command grammar: label / arrow / box / circle / highlight / underline / redact / scroll / follow-up / fallthrough /
  undo / clear all returned the expected verb and mark count.
- Real pointer drag with the Pen armed produced ink; `Esc` cleared it.
- Panel: 17 panes clicked with no failures, no horizontal overflow, `#dc143c` accent and `#080808` body.
- Fixed runtime errors found during the pass: `sfx.js` `window.Jarvis` → `window.Roamie` and the panel
  Second Brain page's undefined `using` reference.

## Build

```bash
cd showcase/tauri/sidecar && npm ci && npm run build
cd .. && ./build.sh dev      # debug build: sidecar bundle, node runtime, voice + hands helpers, roamies.exe
./build.sh                   # release installer
```
