# Floating Lyrics

Floating Lyrics includes a separate transparent, borderless desktop overlay with a two-line manual test mode and configurable topmost behavior.

## Run on Windows

1. Run `npm run tauri dev`.
2. In **Desktop overlay**, edit the two sample lines and set X/Y and width/height in logical screen pixels. Geometry and **Always on top** changes apply immediately and are saved locally.
3. Use **Show / update overlay** to display it or **Hide overlay** to close it. Disable **Click-through** to drag the overlay; enable it to pass mouse clicks through.

The overlay starts hidden and restores its saved position, size, click-through, and topmost settings on launch. Its background is transparent; the two white lines use a dark text shadow for legibility.

## OBS Studio

Add a **Window Capture** source and select **Floating Lyrics Overlay**. On Windows, use the Windows Graphics Capture method where available. The overlay window is intended as a distinct capture target, rather than capturing the main controls window.

OBS capture was not verified in this environment because OBS Studio was unavailable.
