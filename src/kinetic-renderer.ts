import type { OverlayLyrics, OverlayRenderer } from "./overlay-types";

export function createKineticRenderer(standardFallback: OverlayRenderer): OverlayRenderer {
  return {
    render(lyrics: OverlayLyrics): void {
      standardFallback.render(lyrics);
    },
  };
}
