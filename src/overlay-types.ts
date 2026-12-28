export type OverlayMode = "standard" | "kinetic";
export type KineticPreset = "editorial" | "minimal" | "explosive";
export type KineticEasing = "snappy" | "smooth" | "linear";
export type KineticMotionStyle = "editorial" | "float" | "drift" | "pulse";
export type KineticTypography = "condensed" | "neutral";
export type KineticOutline = "mixed" | "solid" | "outline";
export type KineticLayout = "auto" | "single" | "stacked" | "offset" | "wide";

export interface KineticSettings {
  preset: KineticPreset;
  durationMs: number;
  easing: KineticEasing;
  motionStyle: KineticMotionStyle;
  speed: number;
  intensity: number;
  amplitude: number;
  typography: KineticTypography;
  fontSize: number;
  fontWeight: number;
  outline: KineticOutline;
  layout: KineticLayout;
  reducedMotion: boolean;
  accents: boolean;
}

export const DEFAULT_KINETIC_SETTINGS: KineticSettings = {
  preset: "editorial",
  durationMs: 240,
  easing: "snappy",
  motionStyle: "editorial",
  speed: 100,
  intensity: 75,
  amplitude: 45,
  typography: "condensed",
  fontSize: 42,
  fontWeight: 850,
  outline: "mixed",
  layout: "auto",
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
