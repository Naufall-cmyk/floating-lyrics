export type OverlayMode = "standard" | "kinetic";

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
