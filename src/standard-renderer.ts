import type { OverlayLyrics, OverlayRenderer } from "./overlay-types";

const firstLine = document.querySelector<HTMLElement>("#line-1");
const secondLine = document.querySelector<HTMLElement>("#line-2");

export function createStandardRenderer(): OverlayRenderer {
  let hasRenderedInitial = false;

  function animateLine(element: HTMLElement | null): void {
    if (!element) return;
    element.classList.remove("is-entering");
    // Force reflow so rapid timestamp updates cleanly restart motion.
    void element.offsetWidth;
    element.classList.add("is-entering");
  }

  return {
    render(lyrics: OverlayLyrics): void {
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
    },
  };
}
