import { createKineticRenderer, type KineticRenderer } from "./kinetic-renderer";
import { createStandardRenderer } from "./standard-renderer";
import type {
  KineticSettings,
  OverlayLyrics,
  OverlayMode,
  OverlayRenderer,
} from "./overlay-types";
import { DEFAULT_KINETIC_SETTINGS } from "./overlay-types";

export interface OverlayModeController {
  render(lyrics: OverlayLyrics): void;
  setMode(mode: OverlayMode): void;
  setKineticSettings(settings: KineticSettings): void;
  preview(lyrics: OverlayLyrics[]): void;
  dispose(): void;
}

const PREVIEW_COMPOSITIONS = ["single", "stacked", "offset", "wide", "sparse"] as const;

export function createOverlayModeController(
  root: HTMLElement,
  kineticSettings: KineticSettings = DEFAULT_KINETIC_SETTINGS,
): OverlayModeController {
  const standardRenderer = createStandardRenderer();
  const kineticRenderer: KineticRenderer = createKineticRenderer(
    root,
    kineticSettings,
  );
  const renderers: Record<OverlayMode, OverlayRenderer> = {
    standard: standardRenderer,
    kinetic: kineticRenderer,
  };
  let mode: OverlayMode = "standard";
  let latestLyrics: OverlayLyrics | null = null;
  let previewTimer: number | null = null;
  let previewing = false;

  function activeRenderer(): OverlayRenderer {
    return renderers[mode];
  }

  function stopPreview(): void {
    if (previewTimer !== null) {
      window.clearInterval(previewTimer);
      previewTimer = null;
    }
    previewing = false;
    root.classList.toggle("is-kinetic", mode === "kinetic");
  }

  return {
    render(lyrics: OverlayLyrics): void {
      if (previewing) {
        if (latestLyrics === null || JSON.stringify(latestLyrics) === JSON.stringify(lyrics)) {
          latestLyrics = lyrics;
          return;
        }
        stopPreview();
      }
      latestLyrics = lyrics;
      activeRenderer().render(lyrics);
    },
    setMode(nextMode: OverlayMode): void {
      if (mode === nextMode) return;
      stopPreview();
      mode = nextMode;
      root.classList.toggle("is-kinetic", mode === "kinetic");
      if (latestLyrics) activeRenderer().render(latestLyrics);
    },
    setKineticSettings(settings: KineticSettings): void {
      kineticRenderer.setSettings(settings);
    },
    preview(lyrics: OverlayLyrics[]): void {
      stopPreview();
      if (lyrics.length === 0) return;
      previewing = true;
      root.classList.add("is-kinetic");
      let step = 0;
      const renderPreviewStep = (): void => {
        if (step >= lyrics.length) {
          stopPreview();
          if (latestLyrics) activeRenderer().render(latestLyrics);
          return;
        }
        const composition = PREVIEW_COMPOSITIONS[step % PREVIEW_COMPOSITIONS.length];
        kineticRenderer.preview(lyrics[step], composition);
        step += 1;
      };
      renderPreviewStep();
      previewTimer = window.setInterval(renderPreviewStep, 1900);
    },
    dispose(): void {
      stopPreview();
      kineticRenderer.dispose();
    },
  };
}
