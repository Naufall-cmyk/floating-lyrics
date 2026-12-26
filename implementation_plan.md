# Implementation Plan

## Current milestone: Native desktop overlay

**Status: Implemented; Windows runtime verification in progress.**

- Added a separate, initially hidden Tauri 2 window with transparent background, no decorations, always-on-top behavior, and no taskbar entry.
- Added two manually editable test lyric lines, logical-pixel position and size controls, and a click-through toggle.
- Added a dedicated overlay page with transparent CSS and only the two lyric lines.
- Added native drag-to-move behavior, immediate dashboard size/position/topmost updates, and local persistence for overlay settings.
- Added Windows OBS Window Capture setup guidance.

## Verification

- **Build:** `npm run build` passes TypeScript and Vite; both `index.html` and `overlay.html` are emitted. `cargo check` passes.
- **Windows runtime:** Launched the Tauri app and observed both lyric lines in the separate overlay window. The geometry controls were verified against 150% display scaling.
- **Transparency:** The Tauri window and WebView are configured transparent, and the overlay uses transparent document backgrounds. The available window screenshot flattened the background to white, so it could not independently prove desktop alpha compositing.
- **OBS:** OBS Studio was not installed. The user chose to skip its installation, so Window Capture compatibility remains unverified.

## Remaining work

1. **Media and lyrics:** Select supported media sources and a lyrics provider; implement real source state and synchronization.
2. **OBS validation:** Verify the overlay with OBS Window Capture on a Windows machine with OBS installed.
