# Implementation Plan

## Current milestone: Desktop interface and audit

**Status: Complete**

- Built the dark desktop interface and responsive navigation.
- Added working in-window typeface, size, backdrop, and alignment preview controls.
- Marked media, lyrics, desktop overlay, and OBS integration as unavailable rather than simulating those features.
- Fixed navigation selection so it follows direct hash navigation, browser history, and the home link.
- Clarified source and preview labels to avoid implying unavailable integrations.

## Audit results

- **Compilation:** `npm.cmd run build` passes (TypeScript and Vite); `cargo check` passes for the Tauri backend.
- **Runtime:** Loaded the app in the browser at narrow and desktop widths. No page or console errors were observed. Verified typography, size, backdrop, alignment, navigation, and no horizontal overflow at a 390 px viewport.
- **Existing behavior:** No working media, lyric retrieval, overlay, or OBS integration was present in the implementation. The Rust `greet` command is starter-template code and is not exposed by the UI.
- **Missing functionality:** Real media-source detection, lyrics retrieval/synchronization, a native floating overlay, persistent user preferences, and OBS output are not implemented. They remain explicit product work, not simulated UI.
- **Performance:** Frontend output is small (about 4.27 kB gzipped CSS and 0.90 kB gzipped JavaScript). Fonts load from Google Fonts; system fallbacks work if the service is unavailable, but the custom typefaces require network access.

## Future work — not started

1. **Media and lyrics:** Choose supported media sources and a lyrics provider; implement real source state and synchronized lyrics.
2. **Native overlay and preferences:** Create the desktop overlay window and persist its actual appearance settings.
3. **OBS output:** Implement and verify an OBS-compatible output path and connection state.

Do not treat the future work above as implemented. Confirm provider and platform requirements before starting those milestones.
