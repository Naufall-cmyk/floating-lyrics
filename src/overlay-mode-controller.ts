import { createKineticRenderer } from "./kinetic-renderer";
import { createStandardRenderer } from "./standard-renderer";
import type { OverlayLyrics, OverlayMode, OverlayRenderer } from "./overlay-types";

export interface OverlayModeController {
  render(lyrics: OverlayLyrics): void;
  setMode(mode: OverlayMode): void;
}

export function createOverlayModeController(): OverlayModeController {
  const standardRenderer = createStandardRenderer();
  const renderers: Record<OverlayMode, OverlayRenderer> = {
    standard: standardRenderer,
    kinetic: createKineticRenderer(standardRenderer),
  };
  let mode: OverlayMode = "standard";
  let latestLyrics: OverlayLyrics | null = null;

  function activeRenderer(): OverlayRenderer {
    return renderers[mode];
  }

  return {
    render(lyrics: OverlayLyrics): void {
      latestLyrics = lyrics;
      activeRenderer().render(lyrics);
    },
    setMode(nextMode: OverlayMode): void {
      if (mode === nextMode) return;
      mode = nextMode;
      if (latestLyrics) activeRenderer().render(latestLyrics);
    },
  };
}
