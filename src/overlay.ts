import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

interface OverlayLyrics {
  primaryLine: string;
  secondaryLine: string;
}

const firstLine = document.querySelector<HTMLElement>("#line-1");
const secondLine = document.querySelector<HTMLElement>("#line-2");
const overlayWindow = getCurrentWindow();

let hasRenderedInitial = false;

function animateLine(element: HTMLElement | null): void {
  if (!element) return;
  element.classList.remove("is-entering");
  // Force reflow so rapid timestamp updates cleanly restart motion.
  void element.offsetWidth;
  element.classList.add("is-entering");
}

function renderLyrics(lyrics: OverlayLyrics): void {
  const primaryChanged = firstLine?.textContent !== lyrics.primaryLine;
  const secondaryChanged = secondLine?.textContent !== lyrics.secondaryLine;

  if (firstLine) firstLine.textContent = lyrics.primaryLine;
  if (secondLine) secondLine.textContent = lyrics.secondaryLine;

  if (hasRenderedInitial) {
    if (primaryChanged && lyrics.primaryLine.trim().length > 0) {
      animateLine(firstLine);
    }
    if (secondaryChanged && lyrics.secondaryLine.trim().length > 0) {
      animateLine(secondLine);
    }
  } else {
    hasRenderedInitial = true;
  }
}

async function initializeOverlay(): Promise<void> {
  await listen<OverlayLyrics>("lyrics-update", (event) => {
    renderLyrics(event.payload);
  });
  renderLyrics(await invoke<OverlayLyrics>("get_overlay_lyrics"));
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

void initializeOverlay().catch((error: unknown) => {
  console.error("Could not initialize the lyrics overlay.", error);
});
