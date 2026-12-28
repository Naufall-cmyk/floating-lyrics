export type OverlayMode = "standard" | "kinetic";
export type KineticPreset = "editorial" | "minimal" | "explosive";
export type KineticEasing = "snappy" | "smooth" | "linear";

export interface KineticSettings {
  preset: KineticPreset;
  durationMs: number;
  easing: KineticEasing;
  intensity: number;
  reducedMotion: boolean;
  accents: boolean;
}

export const DEFAULT_KINETIC_SETTINGS: KineticSettings = {
  preset: "editorial",
  durationMs: 240,
  easing: "snappy",
  intensity: 75,
  reducedMotion: false,
  accents: true,
};

export interface OverlayLyricLine {
  text: string;
  timestampMs: number | null;
}

export interface OverlayLyrics {
  primaryLine: string;
  secondaryLine: string;
  previousLine: OverlayLyricLine | null;
  currentLine: OverlayLyricLine | null;
  nextLine: OverlayLyricLine | null;
}

export interface OverlayRenderer {
  render(lyrics: OverlayLyrics): void;
}
