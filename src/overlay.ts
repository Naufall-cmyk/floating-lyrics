import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { createOverlayModeController } from "./overlay-mode-controller";
import type { KineticSettings, OverlayLyrics, OverlayMode } from "./overlay-types";

const overlayWindow = getCurrentWindow();
const overlayRoot = document.querySelector<HTMLElement>(".lyrics");
if (!overlayRoot) throw new Error("The overlay renderer root is unavailable.");
const modeController = createOverlayModeController(overlayRoot);

async function initializeOverlay(): Promise<void> {
  await listen<OverlayLyrics>("lyrics-update", (event) => {
    modeController.render(event.payload);
  });
  await listen<OverlayMode>("overlay-mode-updated", (event) => {
    modeController.setMode(event.payload);
  });
  await listen<KineticSettings>("overlay-kinetic-settings-updated", (event) => {
    modeController.setKineticSettings(event.payload);
  });
  await listen<OverlayLyrics[]>("kinetic-preview", (event) => {
    modeController.preview(event.payload);
  });
  const [settings, lyrics] = await Promise.all([
    invoke<{ mode: OverlayMode; kinetic: KineticSettings }>("get_overlay_settings"),
    invoke<OverlayLyrics>("get_overlay_lyrics"),
  ]);
  modeController.setKineticSettings(settings.kinetic);
  modeController.setMode(settings.mode);
  modeController.render(lyrics);
}

document.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;
  void overlayWindow.startDragging().catch((error: unknown) => {
    console.error("Could not drag the lyrics overlay.", error);
    void emit("overlay-settings-error", `Could not drag overlay: ${String(error)}`).catch((emitError: unknown) => {
      console.error("Could not report overlay drag failure.", emitError);
    });
  });
});

window.addEventListener("beforeunload", () => {
  modeController.dispose();
});

void initializeOverlay().catch((error: unknown) => {
  console.error("Could not initialize the lyrics overlay.", error);
});
