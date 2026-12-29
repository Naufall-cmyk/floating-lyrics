import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import type {
  KineticSettings,
  OverlayLyricLine,
  OverlayLyrics,
  OverlayMode,
} from "./overlay-types";
import { DEFAULT_KINETIC_SETTINGS } from "./overlay-types";

// ============================================================================
// Types (matching Rust backend payloads)
// ============================================================================

type PlaybackStatus =
  | "closed"
  | "opened"
  | "changing"
  | "stopped"
  | "playing"
  | "paused"
  | "unknown";

type MediaKind = "music" | "video" | "image" | "unknown";

interface OverlaySettings {
  mode: OverlayMode;
  kinetic: KineticSettings;
  primaryLine: string;
  secondaryLine: string;
  x: number;
  y: number;
  width: number;
  height: number;
  clickThrough: boolean;
  alwaysOnTop: boolean;
}

interface MediaSessionInfo {
  id: string;
  sourceAppId: string;
  displayName: string;
  isCurrent: boolean;
  playbackStatus: PlaybackStatus;
  mediaType: MediaKind;
  isCompatible: boolean;
  title: string;
  artist: string;
}

interface TrackSnapshot {
  sourceId: string;
  sourceName: string;
  sourceAppId: string;
  title: string;
  artist: string;
  album: string;
  durationMs: number | null;
  positionMs: number;
  positionAnchorMs: number;
  lastUpdatedTimeMs: number | null;
  playbackRate: number;
  playbackStatus: PlaybackStatus;
  mediaType: MediaKind;
  canSeek: boolean;
  isPlaying: boolean;
  isFallback: boolean;
  sequence: number;
}

interface MediaStatePayload {
  supported: boolean;
  available: boolean;
  error: string | null;
  selectedSourceId: string | null;
  activeSourceId: string | null;
  sessions: MediaSessionInfo[];
  track: TrackSnapshot | null;
  lastEvent: string | null;
}

interface LyricLine {
  timestampMs: number;
  text: string;
}

interface LyricsSourceInfo {
  provider: string;
  displayName: string;
  recordId: number | null;
  sourceUrl: string | null;
  termsUrl: string | null;
  attribution: string;
  licenseNote: string;
}

interface LyricsResult {
  matchedTitle: string;
  matchedArtist: string;
  matchedAlbum: string | null;
  matchedDurationMs: number | null;
  durationDiffMs: number | null;
  kind: "synced" | "plain" | "instrumental";
  lines: LyricLine[];
  plainLyrics: string | null;
  syncedLrc: string | null;
  fromCache: boolean;
  source: LyricsSourceInfo;
}

interface LyricsErrorPayload {
  kind: string;
  message: string;
  retryAfterSecs: number | null;
}

interface ProviderMetadata {
  id: string;
  displayName: string;
  termsUrl: string | null;
  licenseNote: string;
}

interface LyricsProviderStatus {
  providers: ProviderMetadata[];
  cacheEntries: number;
  cachePath: string | null;
}

interface RecentTrackEntry {
  key: string;
  title: string;
  artist: string;
  album: string;
  sourceName: string;
  durationMs: number | null;
  playedAtMs: number;
}

type ViewId = "home" | "lyrics" | "sources" | "overlay" | "history" | "settings";

// ============================================================================
// Constants & Deterministic Artwork Palette Helper
// ============================================================================

const RECENT_STORAGE_KEY = "floating-lyrics:recent-tracks:v1";
const SIDEBAR_STORAGE_KEY = "floating-lyrics:sidebar-collapsed:v1";
const APPEARANCE_STORAGE_KEY = "floating-lyrics:appearance:v1";
const MAX_RECENTS = 24;

const ART_PALETTES: Array<[string, string, string, string, string]> = [
  ["#b83a5b", "#3a2d6b", "#1e1a28", "rgba(184, 58, 91, 0.14)", "rgba(58, 45, 107, 0.10)"],
  ["#d06d38", "#4d273f", "#241918", "rgba(208, 109, 56, 0.12)", "rgba(77, 39, 63, 0.10)"],
  ["#29788b", "#263664", "#151d26", "rgba(41, 120, 139, 0.13)", "rgba(38, 54, 100, 0.10)"],
  ["#8c3d79", "#2c3468", "#1f1926", "rgba(140, 61, 121, 0.13)", "rgba(44, 52, 104, 0.10)"],
  ["#33755f", "#233c52", "#16201f", "rgba(51, 117, 95, 0.12)", "rgba(35, 60, 82, 0.10)"],
  ["#9c4338", "#3d2f4b", "#221a19", "rgba(156, 67, 56, 0.13)", "rgba(61, 47, 75, 0.09)"],
  ["#4a56a6", "#6b2d56", "#1a1b28", "rgba(74, 86, 166, 0.13)", "rgba(107, 45, 86, 0.10)"],
];

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function getPaletteFor(seed: string): [string, string, string, string, string] {
  if (!seed.trim()) return ART_PALETTES[0];
  return ART_PALETTES[hashString(seed.toLowerCase()) % ART_PALETTES.length];
}

function applyArtworkPalette(element: HTMLElement | null, seed: string): void {
  if (!element) return;
  const [c1, c2, c3] = getPaletteFor(seed);
  element.style.setProperty("--art-c1", c1);
  element.style.setProperty("--art-c2", c2);
  element.style.setProperty("--art-c3", c3);
}

function getMonogram(title: string, artist: string): string {
  const clean = (title || artist).trim();
  if (!clean) return "♪";
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0] ?? ""}${words[1][0] ?? ""}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

function formatTime(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function formatRelativeTime(timestampMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

function formatPlaybackStatus(status: PlaybackStatus): string {
  switch (status) {
    case "playing":
      return "Playing";
    case "paused":
      return "Paused";
    case "stopped":
      return "Stopped";
    case "opened":
      return "Ready";
    case "changing":
      return "Loading";
    case "closed":
      return "Closed";
    default:
      return "Unknown";
  }
}

function formatEventLabel(event: string | null): string {
  switch (event) {
    case "track-changed":
      return "Track changed";
    case "paused":
      return "Paused";
    case "resumed":
      return "Resumed";
    case "seeked":
      return "Seeked";
    case "stopped":
      return "Stopped";
    case "source-selected":
      return "Source selected";
    case "source-changed":
    case "current-session-changed":
      return "Source switched";
    case "sessions-changed":
      return "Sessions updated";
    case "session-opened":
      return "Session opened";
    case "session-closed":
      return "Session closed";
    case "refreshed":
      return "Refreshed";
    case "initial":
      return "Connected";
    case "initializing":
      return "Starting";
    case "error":
      return "Error";
    case "unsupported":
      return "Unsupported";
    default:
      return "Standing by";
  }
}

// ============================================================================
// DOM References
// ============================================================================

const appShell = document.querySelector<HTMLElement>("#app-shell");
const mainArea = document.querySelector<HTMLElement>("#main-area");
const sidebarCollapseBtn = document.querySelector<HTMLButtonElement>("#sidebar-collapse-btn");
const navButtons = [...document.querySelectorAll<HTMLElement>("[data-nav]")];
const navLyricsBadge = document.querySelector<HTMLElement>("#nav-lyrics-badge");
const navSourcesCount = document.querySelector<HTMLElement>("#nav-sources-count");
const navCacheCount = document.querySelector<HTMLElement>("#nav-cache-count");
const sidebarSessionsList = document.querySelector<HTMLElement>("#sidebar-sessions-list");
const sidebarProviderSub = document.querySelector<HTMLElement>("#sidebar-provider-sub");

// Header & Hero
const headerStatus = document.querySelector<HTMLButtonElement>("#header-status");
const headerStatusText = document.querySelector<HTMLElement>("#header-status-text");
const heroRail = document.querySelector<HTMLElement>("#hero-rail");
const heroCarouselNext = document.querySelector<HTMLButtonElement>("#hero-carousel-next");

const heroTrackArt = document.querySelector<HTMLElement>("#hero-track-art");
const heroTrackMonogram = document.querySelector<HTMLElement>("#hero-track-monogram");
const heroTrackSource = document.querySelector<HTMLElement>("#hero-track-source");
const heroTrackEyebrow = document.querySelector<HTMLElement>("#hero-track-eyebrow");
const heroTrackTitle = document.querySelector<HTMLElement>("#hero-track-title");
const heroTrackMeta = document.querySelector<HTMLElement>("#hero-track-meta");
const heroTrackSnippet = document.querySelector<HTMLElement>("#hero-track-snippet");
const heroTrackPlayIcon = document.querySelector<HTMLElement>("#hero-track-play-icon");

const heroLyricsChip = document.querySelector<HTMLElement>("#hero-lyrics-chip");
const heroLyricsEyebrow = document.querySelector<HTMLElement>("#hero-lyrics-eyebrow");
const heroLyricsTitle = document.querySelector<HTMLElement>("#hero-lyrics-title");
const heroLyricsMeta = document.querySelector<HTMLElement>("#hero-lyrics-meta");

const heroOverlayChip = document.querySelector<HTMLElement>("#hero-overlay-chip");
const heroOverlayEyebrow = document.querySelector<HTMLElement>("#hero-overlay-eyebrow");
const heroOverlayTitle = document.querySelector<HTMLElement>("#hero-overlay-title");
const heroOverlayMeta = document.querySelector<HTMLElement>("#hero-overlay-meta");

const heroSourcesChip = document.querySelector<HTMLElement>("#hero-sources-chip");
const heroSourcesMeta = document.querySelector<HTMLElement>("#hero-sources-meta");

// Recents & History
const recentsGrid = document.querySelector<HTMLElement>("#recents-grid");
const recentsLayoutToggle = document.querySelector<HTMLButtonElement>("#recents-layout-toggle");
const historyList = document.querySelector<HTMLElement>("#history-list");
const clearHistoryBtn = document.querySelector<HTMLButtonElement>("#clear-history-btn");

// Lyrics stages (Home strip + Full Lyrics view)
const lyricsStage = document.querySelector<HTMLElement>("#lyrics-stage");
const lyricsBadge = document.querySelector<HTMLElement>("#lyrics-badge");
const lyricsBadgeText = document.querySelector<HTMLElement>("#lyrics-badge-text");
const refreshLyricsButton = document.querySelector<HTMLButtonElement>("#refresh-lyrics");
const stageEmpty = document.querySelector<HTMLElement>("#stage-empty");
const stageEmptyText = document.querySelector<HTMLElement>("#stage-empty-text");
const stageSynced = document.querySelector<HTMLElement>("#stage-synced");
const stagePrevLine = document.querySelector<HTMLElement>("#stage-prev-line");
const stageActiveLine = document.querySelector<HTMLElement>("#stage-active-line");
const stageNextLine = document.querySelector<HTMLElement>("#stage-next-line");
const stagePlain = document.querySelector<HTMLElement>("#stage-plain");
const stagePlainText = document.querySelector<HTMLElement>("#stage-plain-text");
const lyricsAttribution = document.querySelector<HTMLElement>("#lyrics-attribution");
const lyricsCaptionText = document.querySelector<HTMLElement>("#lyrics-caption-text");

const lyricsStageFull = document.querySelector<HTMLElement>("#lyrics-stage-full");
const lyricsViewBadge = document.querySelector<HTMLElement>("#lyrics-view-badge");
const lyricsViewBadgeText = document.querySelector<HTMLElement>("#lyrics-view-badge-text");
const refreshLyricsFullBtn = document.querySelector<HTMLButtonElement>("#refresh-lyrics-full");
const lyricsFullTrackTitle = document.querySelector<HTMLElement>("#lyrics-full-track-title");
const lyricsFullTrackMeta = document.querySelector<HTMLElement>("#lyrics-full-track-meta");
const lyricsFullSourceMeta = document.querySelector<HTMLElement>("#lyrics-full-source-meta");
const fullStageEmpty = document.querySelector<HTMLElement>("#full-stage-empty");
const fullStageEmptyText = document.querySelector<HTMLElement>("#full-stage-empty-text");
const fullLyricsList = document.querySelector<HTMLElement>("#full-lyrics-list");
const fullStagePlain = document.querySelector<HTMLElement>("#full-stage-plain");
const fullStagePlainText = document.querySelector<HTMLElement>("#full-stage-plain-text");
const lyricsFullAttribution = document.querySelector<HTMLElement>("#lyrics-full-attribution");
const lyricsFullCaptionText = document.querySelector<HTMLElement>("#lyrics-full-caption-text");

// Sources view
const mediaSourceSelect = document.querySelector<HTMLSelectElement>("#media-source-select");
const refreshMediaButton = document.querySelector<HTMLButtonElement>("#refresh-media-sources");
const sourceMetaNote = document.querySelector<HTMLElement>("#source-meta-note");
const sourcesSessionList = document.querySelector<HTMLElement>("#sources-session-list");
const telemetrySource = document.querySelector<HTMLElement>("#telemetry-source");
const telemetryStatus = document.querySelector<HTMLElement>("#telemetry-status");
const telemetryKind = document.querySelector<HTMLElement>("#telemetry-kind");
const telemetryEvent = document.querySelector<HTMLElement>("#telemetry-event");
const telemetryPosition = document.querySelector<HTMLElement>("#telemetry-position");

// Overlay view
const overlayStatus = document.querySelector<HTMLElement>("#overlay-status");
const overlayStateBadge = document.querySelector<HTMLElement>("#overlay-state-badge");
const overlayStatusBadgeText = document.querySelector<HTMLElement>("#overlay-status-badge-text");
const showOverlayButton = document.querySelector<HTMLButtonElement>("#show-overlay");
const hideOverlayButton = document.querySelector<HTMLButtonElement>("#hide-overlay");
const previewKineticButton = document.querySelector<HTMLButtonElement>("#preview-kinetic");
const resetKineticButton = document.querySelector<HTMLButtonElement>("#reset-kinetic");
const overlaySyncLive = document.querySelector<HTMLInputElement>("#overlay-sync-live");

// Appearance & Provider Settings
const fontFamilySelect = document.querySelector<HTMLSelectElement>("#font-family");
const fontSizeInput = document.querySelector<HTMLInputElement>("#font-size");
const fontSizeValue = document.querySelector<HTMLOutputElement>("#font-size-value");
const backdropOpacityInput = document.querySelector<HTMLInputElement>("#background-opacity");
const opacityValue = document.querySelector<HTMLOutputElement>("#opacity-value");
const alignButtons = [...document.querySelectorAll<HTMLButtonElement>(".align-button")];

const providerNameEl = document.querySelector<HTMLElement>("#provider-name");
const providerCacheCount = document.querySelector<HTMLElement>("#provider-cache-count");
const providerCachePath = document.querySelector<HTMLElement>("#provider-cache-path");
const providerLicenseNote = document.querySelector<HTMLElement>("#provider-license-note");
const clearCacheBtn = document.querySelector<HTMLButtonElement>("#clear-cache-btn");
const refreshProviderBtn = document.querySelector<HTMLButtonElement>("#refresh-provider-btn");
const cacheStatusNote = document.querySelector<HTMLElement>("#cache-status-note");

// Floating Bottom Player
const playerPreviousButton = document.querySelector<HTMLButtonElement>("#player-previous");
const playerPlayIndicator = document.querySelector<HTMLButtonElement>("#player-play-indicator");
const playerNextButton = document.querySelector<HTMLButtonElement>("#player-next");
const playerPlaySvg = document.querySelector<HTMLElement>("#player-play-svg");
const playerPauseSvg = document.querySelector<HTMLElement>("#player-pause-svg");
const playerCover = document.querySelector<HTMLElement>("#player-cover");
const playerMonogram = document.querySelector<HTMLElement>("#player-monogram");
const trackTitle = document.querySelector<HTMLElement>("#track-title");
const trackSubtitle = document.querySelector<HTMLElement>("#track-subtitle");
const trackPosition = document.querySelector<HTMLElement>("#track-position");
const trackDuration = document.querySelector<HTMLElement>("#track-duration");
const timelineFill = document.querySelector<HTMLElement>("#timeline-fill");

const playerInfoBtn = document.querySelector<HTMLButtonElement>("#player-info-btn");
const playerOverlayToggle = document.querySelector<HTMLButtonElement>("#player-overlay-toggle");
const playerSourceBtn = document.querySelector<HTMLButtonElement>("#player-source-btn");
const playerLyricsBtn = document.querySelector<HTMLButtonElement>("#player-lyrics-btn");
const playerMoreBtn = document.querySelector<HTMLButtonElement>("#player-more-btn");

// Popovers
const popoverSources = document.querySelector<HTMLElement>("#popover-sources");
const popoverSourcesList = document.querySelector<HTMLElement>("#popover-sources-list");
const popoverRefreshSources = document.querySelector<HTMLButtonElement>("#popover-refresh-sources");
const popoverInfo = document.querySelector<HTMLElement>("#popover-info");
const popoverInfoBody = document.querySelector<HTMLElement>("#popover-info-body");
const popoverMore = document.querySelector<HTMLElement>("#popover-more");
const popoverActionRefreshLyrics = document.querySelector<HTMLButtonElement>("#popover-action-refresh-lyrics");
const popoverActionOverlay = document.querySelector<HTMLButtonElement>("#popover-action-overlay");
const popoverActionAppearance = document.querySelector<HTMLButtonElement>("#popover-action-appearance");

// ============================================================================
// State
// ============================================================================

let activeView: ViewId = "home";
let isOverlayVisible = false;
let isMediaControlPending = false;
let latestMediaState: MediaStatePayload | null = null;
let lastOptionsSignature = "";
let lastSessionsUiSignature = "";
let positionFrameId: number | null = null;

let currentTrackKey: string | null = null;
let currentLyrics: LyricsResult | null = null;
let lyricsRequestSeq = 0;
let lastActiveLineIdx: number | null | "unset" = "unset";
let lastOverlayKey = "";
let lastRecordedRecentKey = "";
let fullLyricLineNodes: HTMLElement[] = [];

// ============================================================================
// Navigation & Sidebar Collapse
// ============================================================================

function switchView(view: ViewId, focusSection?: string): void {
  activeView = view;
  const views: ViewId[] = ["home", "lyrics", "sources", "overlay", "history", "settings"];
  for (const id of views) {
    const el = document.querySelector<HTMLElement>(`#view-${id}`);
    if (el) el.hidden = id !== view;
  }

  for (const btn of navButtons) {
    if (!btn.classList.contains("nav-item")) continue;
    const isMatch = btn.dataset.nav === view && !btn.dataset.focusSection;
    btn.classList.toggle("is-active", isMatch);
    if (isMatch) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  }

  playerLyricsBtn?.classList.toggle("is-active", view === "lyrics");

  // Sync V45 persistent topbar title, icon, and quick-switch pill tabs
  const topbarTitles: Record<ViewId, string> = {
    home: "Overview",
    lyrics: "Lyrics",
    sources: "Sources",
    overlay: "Overlay",
    history: "History",
    settings: "Settings",
  };
  const topbarTitleEl = document.querySelector<HTMLElement>("#topbar-page-title");
  if (topbarTitleEl) topbarTitleEl.textContent = topbarTitles[view];
  const topbarIconEl = document.querySelector<HTMLElement>("#topbar-page-icon");
  const activeSidebarSvg = document.querySelector<SVGElement>(`.sidebar .nav-item[data-nav="${view}"]:not([data-focus-section]) svg`);
  if (topbarIconEl && activeSidebarSvg) {
    topbarIconEl.replaceChildren(activeSidebarSvg.cloneNode(true));
  }
  for (const pill of document.querySelectorAll<HTMLButtonElement>(".pill-tab[data-nav]")) {
    const matched = pill.dataset.nav === view;
    pill.classList.toggle("is-active", matched);
    pill.setAttribute("aria-selected", String(matched));
  }
  appShell?.classList.remove("is-mobile-nav-open");

  closeAllPopovers();
  if (mainArea) mainArea.scrollTop = 0;

  if (focusSection === "provider") {
    document.querySelector("#provider-section")?.scrollIntoView({ behavior: "smooth", block: "start" });
  } else if (focusSection === "obs") {
    document.querySelector("#obs-section")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  if (view === "settings") {
    void refreshProviderStatus();
  } else if (view === "history") {
    renderRecentsAndHistory();
  } else if (view === "lyrics" && lastActiveLineIdx !== "unset" && typeof lastActiveLineIdx === "number") {
    scrollFullLyricIntoView(lastActiveLineIdx);
  }
}

for (const btn of navButtons) {
  btn.addEventListener("click", (event) => {
    const target = btn.dataset.nav as ViewId | undefined;
    if (!target) return;
    if (btn.tagName === "A") event.preventDefault();
    switchView(target, btn.dataset.focusSection);
  });
}

function applySidebarCollapsed(collapsed: boolean): void {
  // V45 sidebar: slim by default, expanded when pinned or hovered
  const isPinnedExpanded = !collapsed;
  appShell?.classList.toggle("is-sidebar-pinned", isPinnedExpanded);
  appShell?.classList.toggle("is-sidebar-expanded", isPinnedExpanded);
  if (sidebarCollapseBtn) {
    const label = isPinnedExpanded ? "Collapse sidebar" : "Pin sidebar open";
    sidebarCollapseBtn.setAttribute("aria-label", label);
    sidebarCollapseBtn.title = label;
  }
}

try {
  // Default to slim V45 rail unless user explicitly pinned it open
  applySidebarCollapsed(localStorage.getItem(SIDEBAR_STORAGE_KEY) !== "0");
} catch {
  applySidebarCollapsed(true);
}

sidebarCollapseBtn?.addEventListener("click", () => {
  const nextPinned = !appShell?.classList.contains("is-sidebar-pinned");
  applySidebarCollapsed(!nextPinned);
  try {
    localStorage.setItem(SIDEBAR_STORAGE_KEY, nextPinned ? "0" : "1");
  } catch {
    // Ignore storage restrictions.
  }
});

// V45 Sidebar hover-expand with 150ms collapse delay so brief passes don't flicker
const sidebarEl = document.querySelector<HTMLElement>(".sidebar");
let sidebarCollapseTimer: number | null = null;
sidebarEl?.addEventListener("pointerenter", () => {
  if (window.innerWidth <= 768) return;
  if (sidebarCollapseTimer !== null) {
    window.clearTimeout(sidebarCollapseTimer);
    sidebarCollapseTimer = null;
  }
  appShell?.classList.add("is-sidebar-expanded");
});
sidebarEl?.addEventListener("pointerleave", () => {
  if (window.innerWidth <= 768) return;
  if (appShell?.classList.contains("is-sidebar-pinned")) return;
  sidebarCollapseTimer = window.setTimeout(() => {
    sidebarCollapseTimer = null;
    if (!appShell?.classList.contains("is-sidebar-pinned")) {
      appShell?.classList.remove("is-sidebar-expanded");
    }
  }, 150);
});

// Mobile navigation drawer toggle
const mobileMenuBtn = document.querySelector<HTMLButtonElement>("#mobile-menu-btn");
mobileMenuBtn?.addEventListener("click", () => {
  appShell?.classList.toggle("is-mobile-nav-open");
});

// V45 Theme Toggle (Light / Dark with localStorage + prefers-color-scheme)
const THEME_STORAGE_KEY = "floating-lyrics.theme.v1";
const themeToggleBtn = document.querySelector<HTMLButtonElement>("#theme-toggle-btn");
const metaThemeColor = document.querySelector<HTMLMetaElement>("#meta-theme-color");

function applyTheme(theme: "dark" | "light", persist = true): void {
  document.documentElement.setAttribute("data-theme", theme);
  if (metaThemeColor) {
    metaThemeColor.content = theme === "light" ? "#e7e3ea" : "#242226";
  }
  if (themeToggleBtn) {
    const label = theme === "light" ? "Switch to dark theme" : "Switch to light theme";
    themeToggleBtn.setAttribute("aria-label", label);
    themeToggleBtn.title = label;
  }
  if (persist) {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage restrictions.
    }
  }
}

applyTheme(
  document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark",
  false,
);

themeToggleBtn?.addEventListener("click", () => {
  const current = document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
  applyTheme(current === "light" ? "dark" : "light", true);
});

// V45 Real-Data Activity Bar Card Updater
let v45CachedCount = 0;
function updateV45ActivityBars(): void {
  const sessionsCount = latestMediaState?.sessions.length ?? 0;
  const historyCount = loadRecents().length;
  const linesCount =
    currentLyrics?.kind === "synced"
      ? currentLyrics.lines.length
      : currentLyrics?.kind === "plain" && currentLyrics.plainLyrics
        ? currentLyrics.plainLyrics.split("\n").filter((l) => l.trim()).length
        : 0;

  const setBar = (valId: string, barId: string, count: number, maxRef: number): void => {
    const valEl = document.querySelector<HTMLElement>(valId);
    const barEl = document.querySelector<HTMLElement>(barId);
    if (valEl) valEl.textContent = String(count);
    if (barEl) {
      const pct = count === 0 ? 10 : Math.min(100, Math.max(16, Math.round((count / Math.max(1, maxRef)) * 100)));
      barEl.style.setProperty("--bar-pct", `${pct}%`);
    }
  };

  setBar("#v45-val-sessions", "#v45-bar-sessions", sessionsCount, Math.max(4, sessionsCount));
  setBar("#v45-val-cache", "#v45-bar-cache", v45CachedCount, Math.max(10, v45CachedCount));
  setBar("#v45-val-history", "#v45-bar-history", historyCount, Math.max(12, historyCount));
  setBar("#v45-val-lines", "#v45-bar-lines", linesCount, Math.max(40, linesCount));

  const miniOverlay = document.querySelector<HTMLElement>("#v45-mini-overlay");
  if (miniOverlay) miniOverlay.textContent = isOverlayVisible ? "Visible" : "Hidden";
}

// V45 Magenta Wave Marker & Hover Tooltip
const v45WaveWrap = document.querySelector<HTMLElement>("#v45-wave-wrap");
const v45WaveLine = document.querySelector<SVGPathElement>("#v45-wave-line");
const v45WaveMarker = document.querySelector<SVGCircleElement>("#v45-wave-marker");
const v45WaveTooltip = document.querySelector<HTMLElement>("#v45-wave-tooltip");
const v45WaveTooltipText = document.querySelector<HTMLElement>("#v45-wave-tooltip-text");

function updateV45WaveMarker(progressPct: number, isPlaying: boolean): void {
  v45WaveWrap?.classList.toggle("is-playing", isPlaying);
  if (!v45WaveLine || !v45WaveMarker) return;
  try {
    const totalLen = v45WaveLine.getTotalLength();
    const clamped = Math.max(0, Math.min(1, progressPct / 100));
    const pt = v45WaveLine.getPointAtLength(totalLen * clamped);
    v45WaveMarker.setAttribute("cx", pt.x.toFixed(1));
    v45WaveMarker.setAttribute("cy", pt.y.toFixed(1));
  } catch {
    // Ignore SVG geometry errors when hidden.
  }
}

v45WaveWrap?.addEventListener("pointermove", (event) => {
  if (!v45WaveWrap || !v45WaveTooltip || !v45WaveTooltipText) return;
  const rect = v45WaveWrap.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / Math.max(1, rect.width)));
  const track = latestMediaState?.track;
  const dur = track?.durationMs ?? null;
  v45WaveTooltip.hidden = false;
  v45WaveTooltip.style.left = `${Math.min(rect.width - 72, Math.max(8, event.clientX - rect.left - 24))}px`;
  v45WaveTooltipText.textContent = dur !== null && dur > 0 ? formatTime(dur * ratio) : `${Math.round(ratio * 100)}%`;
});
v45WaveWrap?.addEventListener("pointerleave", () => {
  if (v45WaveTooltip) v45WaveTooltip.hidden = true;
});
updateV45ActivityBars();

heroCarouselNext?.addEventListener("click", () => {
  heroRail?.scrollBy({ left: 380, behavior: "smooth" });
});

recentsLayoutToggle?.addEventListener("click", () => {
  recentsGrid?.classList.toggle("is-single-col");
});

// ============================================================================
// Appearance Controls (Persisted locally, shared across Home & Lyrics views)
// ============================================================================

interface AppearancePrefs {
  font: "sans" | "serif" | "mono";
  size: number;
  backdrop: number;
  align: "left" | "center" | "right";
}

function updateRangeProgress(input: HTMLInputElement): void {
  const min = Number(input.min);
  const max = Number(input.max);
  const progress = ((Number(input.value) - min) / (max - min)) * 100;
  input.style.setProperty("--range-progress", `${progress}%`);
}

function applyAppearance(prefs: AppearancePrefs, persist = true): void {
  const stages = [lyricsStage, lyricsStageFull].filter(Boolean) as HTMLElement[];
  for (const stage of stages) {
    stage.dataset.font = prefs.font;
    stage.dataset.align = prefs.align;
    const size = stage === lyricsStageFull ? Math.round(prefs.size * 1.2) : prefs.size;
    stage.style.setProperty("--preview-font-size", `${size}px`);
    stage.style.setProperty("--preview-backdrop-opacity", `${prefs.backdrop / 100}`);
  }

  if (fontFamilySelect) fontFamilySelect.value = prefs.font;
  if (fontSizeInput) {
    fontSizeInput.value = String(prefs.size);
    updateRangeProgress(fontSizeInput);
  }
  if (fontSizeValue) fontSizeValue.textContent = `${prefs.size} px`;
  if (backdropOpacityInput) {
    backdropOpacityInput.value = String(prefs.backdrop);
    updateRangeProgress(backdropOpacityInput);
  }
  if (opacityValue) opacityValue.textContent = `${prefs.backdrop}%`;

  for (const button of alignButtons) {
    const selected = button.dataset.align === prefs.align;
    button.classList.toggle("is-selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  }

  if (persist) {
    try {
      localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore storage errors.
    }
  }
}

function readAppearance(): AppearancePrefs {
  const selectedAlign =
    (alignButtons.find((b) => b.classList.contains("is-selected"))?.dataset.align as
      | "left"
      | "center"
      | "right"
      | undefined) ?? "center";
  return {
    font: (fontFamilySelect?.value as "sans" | "serif" | "mono") ?? "sans",
    size: Number(fontSizeInput?.value ?? 26),
    backdrop: Number(backdropOpacityInput?.value ?? 56),
    align: selectedAlign,
  };
}

try {
  const saved = localStorage.getItem(APPEARANCE_STORAGE_KEY);
  if (saved) {
    const parsed = JSON.parse(saved) as Partial<AppearancePrefs>;
    applyAppearance(
      {
        font: parsed.font === "serif" || parsed.font === "mono" ? parsed.font : "sans",
        size: typeof parsed.size === "number" ? Math.min(40, Math.max(16, parsed.size)) : 26,
        backdrop:
          typeof parsed.backdrop === "number" ? Math.min(100, Math.max(20, parsed.backdrop)) : 56,
        align: parsed.align === "left" || parsed.align === "right" ? parsed.align : "center",
      },
      false,
    );
  } else {
    applyAppearance({ font: "sans", size: 26, backdrop: 56, align: "center" }, false);
  }
} catch {
  applyAppearance({ font: "sans", size: 26, backdrop: 56, align: "center" }, false);
}

fontFamilySelect?.addEventListener("change", () => applyAppearance(readAppearance()));
fontSizeInput?.addEventListener("input", () => applyAppearance(readAppearance()));
backdropOpacityInput?.addEventListener("input", () => applyAppearance(readAppearance()));
for (const button of alignButtons) {
  button.addEventListener("click", () => {
    for (const item of alignButtons) item.classList.toggle("is-selected", item === button);
    applyAppearance(readAppearance());
  });
}

// ============================================================================
// Real Recently Played History (localStorage, populated solely from GSMTC)
// ============================================================================

function loadRecents(): RecentTrackEntry[] {
  try {
    const raw = localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RecentTrackEntry[]) : [];
  } catch {
    return [];
  }
}

function saveRecents(entries: RecentTrackEntry[]): void {
  try {
    localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(entries.slice(0, MAX_RECENTS)));
  } catch {
    // Ignore storage errors.
  }
}

function recordRecentTrack(track: TrackSnapshot): void {
  const title = track.title.trim();
  const artist = track.artist.trim();
  if (!title) return;
  const key = `${title.toLowerCase()}|${artist.toLowerCase()}`;
  if (key === lastRecordedRecentKey) return;
  lastRecordedRecentKey = key;

  const existing = loadRecents().filter((item) => item.key !== key);
  const next: RecentTrackEntry[] = [
    {
      key,
      title,
      artist: artist || track.sourceName,
      album: track.album.trim(),
      sourceName: track.sourceName,
      durationMs: track.durationMs,
      playedAtMs: Date.now(),
    },
    ...existing,
  ].slice(0, MAX_RECENTS);

  saveRecents(next);
  renderRecentsAndHistory();
}

function createTrackRowElement(entry: RecentTrackEntry, showPlayedAgo: boolean): HTMLElement {
  const row = document.createElement("div");
  row.className = "track-row";

  const cover = document.createElement("div");
  cover.className = "track-row-cover art-surface";
  applyArtworkPalette(cover, `${entry.artist} ${entry.title}`);
  const mono = document.createElement("span");
  mono.className = "art-monogram";
  mono.textContent = getMonogram(entry.title, entry.artist);
  cover.appendChild(mono);

  const meta = document.createElement("div");
  meta.className = "track-row-meta";
  const titleEl = document.createElement("div");
  titleEl.className = "track-row-title";
  titleEl.textContent = entry.title;
  const artistEl = document.createElement("div");
  artistEl.className = "track-row-artist";
  artistEl.textContent = entry.album ? `${entry.artist} · ${entry.album}` : entry.artist;
  meta.append(titleEl, artistEl);

  const tail = document.createElement("div");
  tail.className = "track-row-tail";
  const parts: string[] = [];
  if (showPlayedAgo) parts.push(formatRelativeTime(entry.playedAtMs));
  else if (entry.durationMs !== null) parts.push(formatTime(entry.durationMs));
  else parts.push(entry.sourceName);
  tail.textContent = parts.join(" · ");

  row.append(cover, meta, tail);
  return row;
}

function renderRecentsAndHistory(): void {
  const entries = loadRecents();

  if (recentsGrid) {
    recentsGrid.replaceChildren();
    if (entries.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state-row glass-subtle";
      empty.textContent =
        "No recently played tracks yet. Play music in a compatible Windows app to build your listening history.";
      recentsGrid.appendChild(empty);
    } else {
      for (const entry of entries.slice(0, 9)) {
        recentsGrid.appendChild(createTrackRowElement(entry, false));
      }
    }
  }

  if (historyList) {
    historyList.replaceChildren();
    if (entries.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state-row glass-subtle";
      empty.textContent = "Listening history is empty.";
      historyList.appendChild(empty);
    } else {
      for (const entry of entries) {
        historyList.appendChild(createTrackRowElement(entry, true));
      }
    }
  }
}

clearHistoryBtn?.addEventListener("click", () => {
  lastRecordedRecentKey = "";
  saveRecents([]);
  renderRecentsAndHistory();
});

renderRecentsAndHistory();

// ============================================================================
// Popovers (Source selector, Track Info, More Actions)
// ============================================================================

function closeAllPopovers(): void {
  const pairs: Array<[HTMLElement | null, HTMLButtonElement | null]> = [
    [popoverSources, playerSourceBtn],
    [popoverInfo, playerInfoBtn],
    [popoverMore, playerMoreBtn],
  ];
  for (const [pop, btn] of pairs) {
    if (pop) pop.hidden = true;
    btn?.setAttribute("aria-expanded", "false");
  }
}

function togglePopover(popover: HTMLElement | null, trigger: HTMLButtonElement | null): void {
  if (!popover || !trigger) return;
  const willOpen = popover.hidden;
  closeAllPopovers();
  if (!willOpen) return;

  popover.hidden = false;
  trigger.setAttribute("aria-expanded", "true");

  const rect = trigger.getBoundingClientRect();
  const popRect = popover.getBoundingClientRect();
  const left = Math.min(
    window.innerWidth - popRect.width - 14,
    Math.max(14, rect.right - popRect.width),
  );
  const bottom = window.innerHeight - rect.top + 14;
  popover.style.left = `${left}px`;
  popover.style.bottom = `${bottom}px`;
}

playerSourceBtn?.addEventListener("click", (event) => {
  event.stopPropagation();
  togglePopover(popoverSources, playerSourceBtn);
});

playerInfoBtn?.addEventListener("click", (event) => {
  event.stopPropagation();
  updateInfoPopover();
  togglePopover(popoverInfo, playerInfoBtn);
});

playerMoreBtn?.addEventListener("click", (event) => {
  event.stopPropagation();
  togglePopover(popoverMore, playerMoreBtn);
});

playerLyricsBtn?.addEventListener("click", () => {
  switchView(activeView === "lyrics" ? "home" : "lyrics");
});

popoverActionRefreshLyrics?.addEventListener("click", () => {
  closeAllPopovers();
  maybeFetchLyricsForTrack(latestMediaState?.track ?? null, true);
});

popoverActionOverlay?.addEventListener("click", () => switchView("overlay"));
popoverActionAppearance?.addEventListener("click", () => switchView("settings"));

document.addEventListener("click", (event) => {
  const target = event.target as Node;
  const insidePopover =
    popoverSources?.contains(target) ||
    popoverInfo?.contains(target) ||
    popoverMore?.contains(target);
  const onTrigger =
    playerSourceBtn?.contains(target) ||
    playerInfoBtn?.contains(target) ||
    playerMoreBtn?.contains(target);
  if (!insidePopover && !onTrigger) closeAllPopovers();
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeAllPopovers();
});

function updateInfoPopover(): void {
  if (!popoverInfoBody) return;
  popoverInfoBody.replaceChildren();

  const addLine = (label: string, value: string): void => {
    const p = document.createElement("div");
    const strong = document.createElement("strong");
    strong.textContent = `${label}: `;
    p.append(strong, document.createTextNode(value));
    popoverInfoBody.appendChild(p);
  };

  const track = latestMediaState?.track ?? null;
  if (!track) {
    addLine("Status", "No active Windows media session");
    addLine("Provider", "LRCLIB (lrclib.net)");
    return;
  }

  addLine("Source", `${track.sourceName} (${formatPlaybackStatus(track.playbackStatus)})`);
  addLine("Track", track.title || "Untitled");
  if (track.artist) addLine("Artist", track.artist);
  if (track.album) addLine("Album", track.album);
  addLine("Media", `${track.mediaType.toUpperCase()} · ${track.canSeek ? "Seekable" : "No seek"}`);

  if (currentLyrics) {
    const diff =
      currentLyrics.durationDiffMs !== null
        ? ` (Δ${(currentLyrics.durationDiffMs / 1000).toFixed(1)}s)`
        : "";
    addLine(
      "Lyrics",
      `${currentLyrics.kind.toUpperCase()} · ${currentLyrics.fromCache ? "Cached" : "Live"}${diff}`,
    );
    addLine("Attribution", currentLyrics.source.attribution);
  } else {
    addLine("Lyrics", lyricsBadgeText?.textContent ?? "Waiting");
  }
}

// ============================================================================
// Overlay Settings & Controls (100% existing Tauri contract preserved)
// ============================================================================

function setOverlayStatus(message: string, isError = false): void {
  if (overlayStatus) {
    overlayStatus.textContent = message;
    overlayStatus.classList.toggle("is-error", isError);
  }
  if (overlayStatusBadgeText) {
    overlayStatusBadgeText.textContent = isError ? "Error" : isOverlayVisible ? "Visible" : "Hidden";
  }
  overlayStateBadge?.classList.toggle("is-live", isOverlayVisible && !isError);
  overlayStateBadge?.classList.toggle("is-error", isError);
  playerOverlayToggle?.classList.toggle("is-active", isOverlayVisible);
  updateV45ActivityBars();
}

function readOverlaySettings(): OverlaySettings {
  const durationMs = Number(
    document.querySelector<HTMLInputElement>("#kinetic-duration")?.value,
  );
  const intensity = Number(
    document.querySelector<HTMLInputElement>("#kinetic-intensity")?.value,
  );
  const speed = Number(document.querySelector<HTMLInputElement>("#kinetic-speed")?.value);
  const amplitude = Number(
    document.querySelector<HTMLInputElement>("#kinetic-amplitude")?.value,
  );
  const fontSize = Number(
    document.querySelector<HTMLInputElement>("#kinetic-font-size")?.value,
  );
  const fontWeight = Number(
    document.querySelector<HTMLInputElement>("#kinetic-font-weight")?.value,
  );
  const presetValue = document.querySelector<HTMLSelectElement>("#kinetic-preset")?.value;
  const easingValue = document.querySelector<HTMLSelectElement>("#kinetic-easing")?.value;
  const motionStyleValue =
    document.querySelector<HTMLSelectElement>("#kinetic-motion-style")?.value;
  const typographyValue =
    document.querySelector<HTMLSelectElement>("#kinetic-typography")?.value;
  const outlineValue = document.querySelector<HTMLSelectElement>("#kinetic-outline")?.value;
  const layoutValue = document.querySelector<HTMLSelectElement>("#kinetic-layout")?.value;
  return {
    mode: document.querySelector<HTMLSelectElement>("#overlay-mode")?.value === "kinetic"
      ? "kinetic"
      : "standard",
    kinetic: {
      preset: presetValue === "minimal" || presetValue === "explosive"
        ? presetValue
        : "editorial",
      durationMs: Number.isFinite(durationMs) ? durationMs : 240,
      easing: easingValue === "smooth" || easingValue === "linear"
        ? easingValue
        : "snappy",
      motionStyle:
        motionStyleValue === "float" || motionStyleValue === "drift" || motionStyleValue === "pulse"
          ? motionStyleValue
          : "editorial",
      speed: Number.isFinite(speed) ? speed : 100,
      intensity: Number.isFinite(intensity) ? intensity : 75,
      amplitude: Number.isFinite(amplitude) ? amplitude : 45,
      typography: typographyValue === "neutral" ? typographyValue : "condensed",
      fontSize: Number.isFinite(fontSize) ? fontSize : 42,
      fontWeight: Number.isFinite(fontWeight) ? fontWeight : 850,
      outline: outlineValue === "solid" || outlineValue === "outline" ? outlineValue : "mixed",
      layout:
        layoutValue === "single" ||
        layoutValue === "stacked" ||
        layoutValue === "offset" ||
        layoutValue === "wide"
          ? layoutValue
          : "auto",
      reducedMotion:
        document.querySelector<HTMLInputElement>("#kinetic-reduced-motion")?.checked ?? false,
      accents: document.querySelector<HTMLInputElement>("#kinetic-accents")?.checked ?? true,
    },
    primaryLine: (document.querySelector<HTMLInputElement>("#overlay-line-1")?.value ?? "").trim(),
    secondaryLine: (document.querySelector<HTMLInputElement>("#overlay-line-2")?.value ?? "").trim(),
    x: Number(document.querySelector<HTMLInputElement>("#overlay-x")?.value),
    y: Number(document.querySelector<HTMLInputElement>("#overlay-y")?.value),
    width: Number(document.querySelector<HTMLInputElement>("#overlay-width")?.value),
    height: Number(document.querySelector<HTMLInputElement>("#overlay-height")?.value),
    clickThrough: document.querySelector<HTMLInputElement>("#overlay-click-through")?.checked ?? false,
    alwaysOnTop: document.querySelector<HTMLInputElement>("#overlay-always-on-top")?.checked ?? true,
  };
}

function renderOverlaySettings(settings: OverlaySettings, includeLyrics = false): void {
  const setVal = (selector: string, value: string | number): void => {
    const input = document.querySelector<HTMLInputElement>(selector);
    if (input) input.value = String(value);
  };
  setVal("#overlay-x", settings.x);
  setVal("#overlay-y", settings.y);
  setVal("#overlay-width", settings.width);
  setVal("#overlay-height", settings.height);
  setVal("#kinetic-duration", settings.kinetic.durationMs);
  setVal("#kinetic-intensity", settings.kinetic.intensity);
  setVal("#kinetic-speed", settings.kinetic.speed);
  setVal("#kinetic-amplitude", settings.kinetic.amplitude);
  setVal("#kinetic-font-size", settings.kinetic.fontSize);
  setVal("#kinetic-font-weight", settings.kinetic.fontWeight);
  const mode = document.querySelector<HTMLSelectElement>("#overlay-mode");
  if (mode) mode.value = settings.mode;
  const preset = document.querySelector<HTMLSelectElement>("#kinetic-preset");
  if (preset) preset.value = settings.kinetic.preset;
  const easing = document.querySelector<HTMLSelectElement>("#kinetic-easing");
  if (easing) easing.value = settings.kinetic.easing;
  const motionStyle = document.querySelector<HTMLSelectElement>("#kinetic-motion-style");
  if (motionStyle) motionStyle.value = settings.kinetic.motionStyle;
  const typography = document.querySelector<HTMLSelectElement>("#kinetic-typography");
  if (typography) typography.value = settings.kinetic.typography;
  const outline = document.querySelector<HTMLSelectElement>("#kinetic-outline");
  if (outline) outline.value = settings.kinetic.outline;
  const layout = document.querySelector<HTMLSelectElement>("#kinetic-layout");
  if (layout) layout.value = settings.kinetic.layout;
  const reducedMotion = document.querySelector<HTMLInputElement>("#kinetic-reduced-motion");
  if (reducedMotion) reducedMotion.checked = settings.kinetic.reducedMotion;
  const accents = document.querySelector<HTMLInputElement>("#kinetic-accents");
  if (accents) accents.checked = settings.kinetic.accents;

  const clickThrough = document.querySelector<HTMLInputElement>("#overlay-click-through");
  if (clickThrough) clickThrough.checked = settings.clickThrough;
  const alwaysOnTop = document.querySelector<HTMLInputElement>("#overlay-always-on-top");
  if (alwaysOnTop) alwaysOnTop.checked = settings.alwaysOnTop;

  if (includeLyrics) {
    setVal("#overlay-line-1", settings.primaryLine);
    setVal("#overlay-line-2", settings.secondaryLine);
  }

  // Update Home overlay card with real saved configuration.
  if (heroOverlayChip) heroOverlayChip.textContent = settings.clickThrough ? "CLICK-THROUGH" : "DRAGGABLE";
  if (heroOverlayEyebrow) heroOverlayEyebrow.textContent = isOverlayVisible ? "Visible now" : "Desktop Window";
  if (heroOverlayTitle) heroOverlayTitle.textContent = `${settings.width} × ${settings.height} Overlay`;
  if (heroOverlayMeta) {
    heroOverlayMeta.textContent = `At (${settings.x}, ${settings.y}) · ${settings.alwaysOnTop ? "Always on top" : "Standard window"}`;
  }
}

async function initializeOverlaySettings(): Promise<void> {
  await listen<OverlaySettings>("overlay-settings-updated", (event) => {
    renderOverlaySettings(event.payload);
  });
  await listen<string>("overlay-settings-error", (event) => {
    setOverlayStatus(event.payload, true);
  });
  renderOverlaySettings(await invoke<OverlaySettings>("get_overlay_settings"), true);
}

const settingsReady = initializeOverlaySettings().catch((error: unknown) => {
  setOverlayStatus(`Overlay settings unavailable: ${String(error)}`, true);
  throw error;
});
void settingsReady.catch(() => {});

async function applyOverlaySettings(show: boolean): Promise<void> {
  const button = show ? showOverlayButton : null;
  if (button) button.disabled = true;
  try {
    const command = show ? "show_overlay" : "update_overlay_settings";
    const settings = readOverlaySettings();
    await invoke(command, { settings });
    if (show) isOverlayVisible = true;
    renderOverlaySettings(settings);
    setOverlayStatus(show ? "Overlay visible · settings applied" : "Overlay settings applied");
  } catch (error) {
    setOverlayStatus(`Could not apply overlay settings: ${String(error)}`, true);
  } finally {
    if (button) button.disabled = false;
  }
}

let settingsUpdateQueue = Promise.resolve();

function queueSettingsUpdate(): void {
  settingsUpdateQueue = settingsUpdateQueue
    .then(async () => {
      await settingsReady;
      await applyOverlaySettings(false);
    })
    .catch((error: unknown) => {
      setOverlayStatus(`Could not apply overlay settings: ${String(error)}`, true);
    });
}

[
  "#overlay-x",
  "#overlay-y",
  "#overlay-width",
  "#overlay-height",
  "#overlay-mode",
  "#kinetic-preset",
  "#kinetic-duration",
  "#kinetic-easing",
  "#kinetic-intensity",
  "#kinetic-motion-style",
  "#kinetic-speed",
  "#kinetic-amplitude",
  "#kinetic-typography",
  "#kinetic-font-size",
  "#kinetic-font-weight",
  "#kinetic-outline",
  "#kinetic-layout",
  "#kinetic-reduced-motion",
  "#kinetic-accents",
  "#overlay-click-through",
  "#overlay-always-on-top",
].forEach((selector) => {
  document.querySelector<HTMLInputElement>(selector)?.addEventListener("change", queueSettingsUpdate);
});

resetKineticButton?.addEventListener("click", async () => {
  const defaults = DEFAULT_KINETIC_SETTINGS;
  const values: Array<[string, string | number]> = [
    ["#kinetic-preset", defaults.preset],
    ["#kinetic-duration", defaults.durationMs],
    ["#kinetic-easing", defaults.easing],
    ["#kinetic-motion-style", defaults.motionStyle],
    ["#kinetic-speed", defaults.speed],
    ["#kinetic-intensity", defaults.intensity],
    ["#kinetic-amplitude", defaults.amplitude],
    ["#kinetic-typography", defaults.typography],
    ["#kinetic-font-size", defaults.fontSize],
    ["#kinetic-font-weight", defaults.fontWeight],
    ["#kinetic-outline", defaults.outline],
    ["#kinetic-layout", defaults.layout],
  ];
  for (const [selector, value] of values) {
    const input = document.querySelector<HTMLInputElement>(selector);
    if (input) input.value = String(value);
  }
  const reducedMotion = document.querySelector<HTMLInputElement>("#kinetic-reduced-motion");
  if (reducedMotion) reducedMotion.checked = defaults.reducedMotion;
  const accents = document.querySelector<HTMLInputElement>("#kinetic-accents");
  if (accents) accents.checked = defaults.accents;
  await settingsReady;
  await settingsUpdateQueue;
  await applyOverlaySettings(false);
});

showOverlayButton?.addEventListener("click", async () => {
  try {
    await settingsReady;
    await settingsUpdateQueue;
    await applyOverlaySettings(true);
  } catch (error) {
    setOverlayStatus(`Could not show overlay: ${String(error)}`, true);
  }
});

function makeKineticPreviewLyrics(): OverlayLyrics[] {
  const samples = [
    "WORDS IN MOTION",
    "SHAPE THE MOMENT",
    "MOVE THROUGH LIGHT",
    "A THOUSAND SPARKS",
    "",
  ];
  return samples.map((text, index) => {
    const previousText = samples[index - 1] ?? "";
    const nextText = samples[index + 1] ?? "";
    const toLine = (lineText: string): OverlayLyricLine | null =>
      lineText ? { text: lineText, timestampMs: null } : null;
    return {
      primaryLine: text,
      secondaryLine: nextText,
      previousLine: toLine(previousText),
      currentLine: text ? { text, timestampMs: null } : { text: "", timestampMs: null },
      nextLine: toLine(nextText),
    };
  });
}

previewKineticButton?.addEventListener("click", async () => {
  previewKineticButton.disabled = true;
  try {
    await settingsReady;
    await settingsUpdateQueue;
    const settings = readOverlaySettings();
    await invoke("show_overlay", { settings });
    isOverlayVisible = true;
    renderOverlaySettings(settings);
    setOverlayStatus("Kinetic preview running · dummy lyrics only");
    await emitTo("overlay", "kinetic-preview", makeKineticPreviewLyrics());
  } catch (error) {
    setOverlayStatus(`Could not preview Kinetic Mode: ${String(error)}`, true);
  } finally {
    previewKineticButton.disabled = false;
  }
});

hideOverlayButton?.addEventListener("click", async () => {
  if (hideOverlayButton) hideOverlayButton.disabled = true;
  try {
    await invoke("hide_overlay");
    isOverlayVisible = false;
    renderOverlaySettings(readOverlaySettings());
    setOverlayStatus("Overlay hidden");
  } catch (error) {
    setOverlayStatus(`Could not hide overlay: ${String(error)}`, true);
  } finally {
    if (hideOverlayButton) hideOverlayButton.disabled = false;
  }
});

playerOverlayToggle?.addEventListener("click", async () => {
  try {
    await settingsReady;
    if (isOverlayVisible) {
      await invoke("hide_overlay");
      isOverlayVisible = false;
      renderOverlaySettings(readOverlaySettings());
      setOverlayStatus("Overlay hidden");
    } else {
      await applyOverlaySettings(true);
    }
  } catch (error) {
    setOverlayStatus(`Overlay toggle failed: ${String(error)}`, true);
  }
});

// ============================================================================
// Lyrics Provider Status & Cache Management
// ============================================================================

async function refreshProviderStatus(): Promise<void> {
  try {
    const status = await invoke<LyricsProviderStatus>("get_lyrics_provider_status");
    const primary = status.providers[0];
    if (providerNameEl && primary) providerNameEl.textContent = primary.displayName;
    if (providerCacheCount) providerCacheCount.textContent = String(status.cacheEntries);
    if (navCacheCount) navCacheCount.textContent = String(status.cacheEntries);
    v45CachedCount = status.cacheEntries;
    updateV45ActivityBars();
    if (providerCachePath) providerCachePath.textContent = status.cachePath ?? "In-memory";
    if (sidebarProviderSub) {
      sidebarProviderSub.textContent = `${status.cacheEntries} cached · Ready`;
    }
    if (providerLicenseNote && primary) {
      providerLicenseNote.replaceChildren(document.createTextNode(`${primary.licenseNote} `));
      if (primary.termsUrl) {
        const link = document.createElement("a");
        link.href = primary.termsUrl;
        link.target = "_blank";
        link.rel = "noreferrer";
        link.textContent = "API terms";
        providerLicenseNote.appendChild(link);
      }
    }
  } catch (error) {
    if (sidebarProviderSub) sidebarProviderSub.textContent = "Unavailable";
    if (cacheStatusNote) {
      cacheStatusNote.textContent = `Status error: ${String(error)}`;
      cacheStatusNote.classList.add("is-error");
    }
  }
}

refreshProviderBtn?.addEventListener("click", () => {
  void refreshProviderStatus();
});

clearCacheBtn?.addEventListener("click", async () => {
  if (!clearCacheBtn) return;
  clearCacheBtn.disabled = true;
  try {
    const removed = await invoke<number>("clear_lyrics_cache");
    if (cacheStatusNote) {
      cacheStatusNote.textContent = `Cleared ${removed} cached ${removed === 1 ? "entry" : "entries"}.`;
      cacheStatusNote.classList.remove("is-error");
    }
    await refreshProviderStatus();
  } catch (error) {
    if (cacheStatusNote) {
      cacheStatusNote.textContent = `Could not clear cache: ${String(error)}`;
      cacheStatusNote.classList.add("is-error");
    }
  } finally {
    clearCacheBtn.disabled = false;
  }
});

// ============================================================================
// Windows GSMTC Real Media Session Integration
// ============================================================================

function computeLivePositionMs(track: TrackSnapshot): number {
  let position = track.positionMs;
  if (track.isPlaying && track.lastUpdatedTimeMs !== null) {
    const elapsed = Math.max(0, Date.now() - track.lastUpdatedTimeMs);
    const rate =
      Number.isFinite(track.playbackRate) && track.playbackRate > 0 ? track.playbackRate : 1;
    position = track.positionAnchorMs + Math.round(elapsed * rate);
  }
  if (track.durationMs !== null) {
    position = Math.min(position, track.durationMs);
  }
  return Math.max(0, position);
}

function stopPositionLoop(): void {
  if (positionFrameId !== null) {
    window.cancelAnimationFrame(positionFrameId);
    positionFrameId = null;
  }
}

function renderTimeline(track: TrackSnapshot | null): void {
  if (!track) {
    if (trackPosition) trackPosition.textContent = "0:00";
    if (trackDuration) trackDuration.textContent = "—:—";
    if (timelineFill) timelineFill.style.width = "0%";
    if (telemetryPosition) telemetryPosition.textContent = "0:00 / —:—";
    return;
  }

  const pos = computeLivePositionMs(track);
  const posStr = formatTime(pos);
  const durStr = track.durationMs !== null ? formatTime(track.durationMs) : "—:—";

  if (trackPosition) trackPosition.textContent = posStr;
  if (trackDuration) trackDuration.textContent = durStr;
  if (telemetryPosition) telemetryPosition.textContent = `${posStr} / ${durStr}`;
  if (timelineFill) {
    const pct =
      track.durationMs !== null && track.durationMs > 0
        ? Math.min(100, Math.max(0, (pos / track.durationMs) * 100))
        : 0;
    timelineFill.style.width = `${pct.toFixed(2)}%`;
    updateV45WaveMarker(pct, track.isPlaying);
  }
}

function tickPosition(): void {
  positionFrameId = null;
  const track = latestMediaState?.track ?? null;
  renderTimeline(track);
  syncDisplayedLyrics(track);
  if (track?.isPlaying) {
    positionFrameId = window.requestAnimationFrame(tickPosition);
  }
}

type MediaControlCommand =
  | "media_play"
  | "media_pause"
  | "media_toggle"
  | "media_next"
  | "media_previous";

function updateMediaControlAvailability(state: MediaStatePayload | null = latestMediaState): void {
  const canControl = Boolean(state?.supported && state.track && !state.error && !isMediaControlPending);
  for (const button of [playerPreviousButton, playerPlayIndicator, playerNextButton]) {
    if (button) button.disabled = !canControl;
  }
}

async function runMediaControl(command: MediaControlCommand): Promise<void> {
  if (!latestMediaState?.track || isMediaControlPending) return;

  isMediaControlPending = true;
  updateMediaControlAvailability();
  try {
    // The returned result only confirms command acceptance; playback state comes from GSMTC events.
    await invoke(command);
  } catch (error) {
    if (headerStatusText) headerStatusText.textContent = `Music control failed: ${String(error)}`;
    headerStatus?.classList.add("is-error");
  } finally {
    isMediaControlPending = false;
    updateMediaControlAvailability();
  }
}

playerPreviousButton?.addEventListener("click", () => void runMediaControl("media_previous"));
playerPlayIndicator?.addEventListener("click", () => void runMediaControl("media_toggle"));
playerNextButton?.addEventListener("click", () => void runMediaControl("media_next"));

async function selectMediaSource(sourceId: string | null): Promise<void> {
  try {
    const updated = await invoke<MediaStatePayload>("select_media_source", { sourceId });
    renderMediaState(updated);
    closeAllPopovers();
  } catch (error) {
    if (headerStatusText) headerStatusText.textContent = `Source switch failed: ${String(error)}`;
    headerStatus?.classList.add("is-error");
  }
}

async function refreshMediaSources(): Promise<void> {
  if (refreshMediaButton) refreshMediaButton.disabled = true;
  if (popoverRefreshSources) popoverRefreshSources.disabled = true;
  try {
    const updated = await invoke<MediaStatePayload>("refresh_media_sources");
    renderMediaState(updated);
  } catch (error) {
    if (headerStatusText) headerStatusText.textContent = `Refresh failed: ${String(error)}`;
    headerStatus?.classList.add("is-error");
  } finally {
    if (refreshMediaButton) refreshMediaButton.disabled = false;
    if (popoverRefreshSources) popoverRefreshSources.disabled = false;
  }
}

function syncSourceSelectors(state: MediaStatePayload): void {
  // 1. Sources view <select>
  if (mediaSourceSelect) {
    const selectSig = state.sessions
      .map((s) => `${s.id}|${s.displayName}|${s.playbackStatus}|${s.isCurrent ? 1 : 0}`)
      .join(";;");
    if (selectSig !== lastOptionsSignature) {
      lastOptionsSignature = selectSig;
      const frag = document.createDocumentFragment();
      const autoOpt = document.createElement("option");
      autoOpt.value = "auto";
      autoOpt.textContent = "Auto (current session)";
      frag.appendChild(autoOpt);
      for (const s of state.sessions) {
        const opt = document.createElement("option");
        opt.value = s.id;
        opt.textContent = `${s.displayName} — ${formatPlaybackStatus(s.playbackStatus)}${s.isCurrent ? " · Current" : ""}`;
        frag.appendChild(opt);
      }
      mediaSourceSelect.replaceChildren(frag);
    }
    const targetVal = state.selectedSourceId ?? "auto";
    if (mediaSourceSelect.value !== targetVal) mediaSourceSelect.value = targetVal;
    mediaSourceSelect.disabled = !state.supported;
  }

  // 2. Sidebar session list, Sources cards, and Floating Player popover
  const uiSig = `${state.selectedSourceId ?? "auto"}||${state.activeSourceId ?? ""}||${state.sessions
    .map((s) => `${s.id}|${s.displayName}|${s.playbackStatus}|${s.title}|${s.artist}|${s.isCurrent ? 1 : 0}`)
    .join(";;")}`;
  if (uiSig === lastSessionsUiSignature) return;
  lastSessionsUiSignature = uiSig;

  if (navSourcesCount) navSourcesCount.textContent = String(state.sessions.length);

  // Sidebar dynamic session list
  if (sidebarSessionsList) {
    sidebarSessionsList.replaceChildren();
    if (state.sessions.length === 0) {
      const note = document.createElement("div");
      note.className = "nav-empty-note";
      note.textContent = "No active sessions";
      sidebarSessionsList.appendChild(note);
    } else {
      for (const session of state.sessions) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "nav-item";
        btn.title = `${session.displayName} — ${formatPlaybackStatus(session.playbackStatus)}`;
        if (state.activeSourceId === session.id) btn.classList.add("is-active");
        const dot = document.createElement("span");
        dot.className = `nav-session-dot ${
          session.playbackStatus === "playing"
            ? "is-playing"
            : session.playbackStatus === "paused"
              ? "is-paused"
              : ""
        }`;
        const label = document.createElement("span");
        label.className = "nav-text";
        label.textContent = session.displayName;
        btn.append(dot, label);
        btn.addEventListener("click", () => void selectMediaSource(session.id));
        sidebarSessionsList.appendChild(btn);
      }
    }
  }

  // Sources view cards
  if (sourcesSessionList) {
    sourcesSessionList.replaceChildren();
    const autoCard = document.createElement("button");
    autoCard.type = "button";
    autoCard.className = `session-card${state.selectedSourceId === null ? " is-selected" : ""}`;
    const autoIcon = document.createElement("div");
    autoIcon.className = "session-icon";
    autoIcon.textContent = "A";
    const autoBody = document.createElement("div");
    autoBody.className = "session-body";
    const autoName = document.createElement("div");
    autoName.className = "session-name";
    autoName.textContent = "Auto (Windows Current Session)";
    const autoSub = document.createElement("div");
    autoSub.className = "session-sub";
    autoSub.textContent =
      state.sessions.length > 0
        ? `Following active compatible session (${state.sessions.length} detected)`
        : "Waiting for a compatible Windows media player";
    autoBody.append(autoName, autoSub);
    autoCard.append(autoIcon, autoBody);
    autoCard.addEventListener("click", () => void selectMediaSource(null));
    sourcesSessionList.appendChild(autoCard);

    for (const session of state.sessions) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = `session-card${state.selectedSourceId === session.id ? " is-selected" : ""}`;
      const icon = document.createElement("div");
      icon.className = "session-icon art-surface";
      applyArtworkPalette(icon, session.displayName);
      icon.textContent = getMonogram(session.displayName, "");
      const body = document.createElement("div");
      body.className = "session-body";
      const name = document.createElement("div");
      name.className = "session-name";
      name.textContent = session.displayName;
      const badge = document.createElement("span");
      badge.className = `pill-badge${
        session.playbackStatus === "playing"
          ? " is-accent"
          : session.playbackStatus === "paused"
            ? " is-warn"
            : ""
      }`;
      badge.textContent = formatPlaybackStatus(session.playbackStatus);
      name.appendChild(badge);
      const sub = document.createElement("div");
      sub.className = "session-sub";
      const detail = [session.title, session.artist].filter(Boolean).join(" · ");
      sub.textContent = detail || `${session.mediaType.toUpperCase()} session`;
      body.append(name, sub);
      card.append(icon, body);
      card.addEventListener("click", () => void selectMediaSource(session.id));
      sourcesSessionList.appendChild(card);
    }
  }

  // Floating player popover list
  if (popoverSourcesList) {
    popoverSourcesList.replaceChildren();
    const autoItem = document.createElement("button");
    autoItem.type = "button";
    autoItem.className = `popover-item${state.selectedSourceId === null ? " is-active" : ""}`;
    const autoMeta = document.createElement("span");
    autoMeta.className = "item-meta";
    const autoTitle = document.createElement("span");
    autoTitle.textContent = "Auto (current session)";
    const autoSub = document.createElement("span");
    autoSub.className = "item-sub";
    autoSub.textContent = "Follows Windows active player";
    autoMeta.append(autoTitle, autoSub);
    autoItem.appendChild(autoMeta);
    autoItem.addEventListener("click", () => void selectMediaSource(null));
    popoverSourcesList.appendChild(autoItem);

    for (const session of state.sessions) {
      const item = document.createElement("button");
      item.type = "button";
      item.className = `popover-item${state.selectedSourceId === session.id ? " is-active" : ""}`;
      const dot = document.createElement("span");
      dot.className = `nav-session-dot ${
        session.playbackStatus === "playing"
          ? "is-playing"
          : session.playbackStatus === "paused"
            ? "is-paused"
            : ""
      }`;
      const meta = document.createElement("span");
      meta.className = "item-meta";
      const title = document.createElement("span");
      title.textContent = session.displayName;
      const sub = document.createElement("span");
      sub.className = "item-sub";
      sub.textContent =
        [formatPlaybackStatus(session.playbackStatus), session.title].filter(Boolean).join(" · ");
      meta.append(title, sub);
      item.append(dot, meta);
      item.addEventListener("click", () => void selectMediaSource(session.id));
      popoverSourcesList.appendChild(item);
    }
  }
}

function renderMediaState(state: MediaStatePayload): void {
  latestMediaState = state;
  syncSourceSelectors(state);

  const track = state.track;
  const isPlaying = Boolean(track?.isPlaying);
  const isPaused = track?.playbackStatus === "paused";
  const hasError = Boolean(state.error);
  updateMediaControlAvailability(state);

  headerStatus?.classList.toggle("is-playing", isPlaying && !hasError);
  headerStatus?.classList.toggle("is-paused", isPaused && !hasError);
  headerStatus?.classList.toggle("is-error", hasError);

  if (headerStatusText) {
    if (hasError) headerStatusText.textContent = state.error ?? "GSMTC unavailable";
    else if (track) {
      headerStatusText.textContent = `${track.sourceName} · ${formatPlaybackStatus(track.playbackStatus)}`;
    } else if (!state.available) {
      headerStatusText.textContent = "Connecting to Windows media…";
    } else {
      headerStatusText.textContent = "No active media session";
    }
  }

  // The icon mirrors event-driven playback state; clicks send a separate toggle request.
  playerPlayIndicator?.classList.toggle("is-playing", isPlaying);
  if (playerPlaySvg) playerPlaySvg.hidden = isPlaying;
  if (playerPauseSvg) playerPauseSvg.hidden = !isPlaying;
  if (playerPlayIndicator) {
    const controlLabel = isPlaying ? "Pause playback" : "Play playback";
    playerPlayIndicator.setAttribute(
      "aria-label",
      track ? controlLabel : "Playback controls unavailable: no active media session",
    );
    playerPlayIndicator.title = track ? controlLabel : "No active media session";
  }
  if (heroTrackPlayIcon) {
    heroTrackPlayIcon.replaceChildren();
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "currentColor");
    if (isPlaying) {
      const r1 = document.createElementNS(ns, "rect");
      r1.setAttribute("x", "7");
      r1.setAttribute("y", "5");
      r1.setAttribute("width", "3.6");
      r1.setAttribute("height", "14");
      r1.setAttribute("rx", "1");
      const r2 = document.createElementNS(ns, "rect");
      r2.setAttribute("x", "13.4");
      r2.setAttribute("y", "5");
      r2.setAttribute("width", "3.6");
      r2.setAttribute("height", "14");
      r2.setAttribute("rx", "1");
      svg.append(r1, r2);
    } else {
      const path = document.createElementNS(ns, "path");
      path.setAttribute("d", "M8 5.5v13l11-6.5L8 5.5Z");
      svg.appendChild(path);
    }
    heroTrackPlayIcon.appendChild(svg);
  }

  // Update artwork, ambient glow, hero card, player dock, and telemetry
  if (track) {
    const seed = `${track.artist} ${track.album || track.title}`;
    const [, , , ambA, ambB] = getPaletteFor(seed);
    appShell?.style.setProperty("--ambient-a", ambA);
    appShell?.style.setProperty("--ambient-b", ambB);
    applyArtworkPalette(heroTrackArt, seed);
    applyArtworkPalette(playerCover, seed);

    const mono = getMonogram(track.title, track.artist);
    if (heroTrackMonogram) heroTrackMonogram.textContent = mono;
    if (playerMonogram) playerMonogram.textContent = mono;

    const cleanTitle = track.title.trim() || "Untitled media";
    const metaParts = [track.artist.trim(), track.album.trim()].filter(Boolean);
    const metaText = metaParts.join(" · ") || track.sourceName;

    if (trackTitle) trackTitle.textContent = cleanTitle;
    if (trackSubtitle) trackSubtitle.textContent = metaText;

    if (heroTrackSource) heroTrackSource.textContent = track.sourceName.toUpperCase();
    if (heroTrackEyebrow) heroTrackEyebrow.textContent = formatPlaybackStatus(track.playbackStatus);
    if (heroTrackTitle) heroTrackTitle.textContent = cleanTitle;
    if (heroTrackMeta) heroTrackMeta.textContent = metaText;

    if (lyricsFullTrackTitle) lyricsFullTrackTitle.textContent = cleanTitle;
    if (lyricsFullTrackMeta) lyricsFullTrackMeta.textContent = metaText;

    if (telemetrySource) telemetrySource.textContent = `${track.sourceName} (${track.sourceAppId})`;
    if (telemetryStatus) telemetryStatus.textContent = formatPlaybackStatus(track.playbackStatus);
    if (telemetryKind) {
      telemetryKind.textContent = `${track.mediaType.toUpperCase()} · ${track.canSeek ? "Seekable" : "No seek"}`;
    }

    recordRecentTrack(track);
  } else {
    appShell?.style.setProperty("--ambient-a", "rgba(76, 141, 246, 0.065)");
    appShell?.style.setProperty("--ambient-b", "rgba(88, 118, 224, 0.045)");
    if (heroTrackMonogram) heroTrackMonogram.textContent = "♪";
    if (playerMonogram) playerMonogram.textContent = "♪";
    if (trackTitle) trackTitle.textContent = "Nothing playing yet";
    if (trackSubtitle) {
      trackSubtitle.textContent = hasError
        ? "Windows media controls unavailable"
        : "Waiting for Windows media session";
    }
    if (heroTrackSource) heroTrackSource.textContent = "GSMTC";
    if (heroTrackEyebrow) heroTrackEyebrow.textContent = "Waiting for media";
    if (heroTrackTitle) heroTrackTitle.textContent = "Nothing playing yet";
    if (heroTrackMeta) {
      heroTrackMeta.textContent = "Play music in a compatible Windows app to connect";
    }
    if (heroTrackSnippet) heroTrackSnippet.hidden = true;
    if (lyricsFullTrackTitle) lyricsFullTrackTitle.textContent = "No active track";
    if (lyricsFullTrackMeta) {
      lyricsFullTrackMeta.textContent = "Play music in a compatible Windows player to synchronize lyrics.";
    }
    if (telemetrySource) telemetrySource.textContent = "—";
    if (telemetryStatus) telemetryStatus.textContent = "—";
    if (telemetryKind) telemetryKind.textContent = "—";
  }

  if (telemetryEvent) telemetryEvent.textContent = formatEventLabel(state.lastEvent);

  const count = state.sessions.length;
  if (heroSourcesChip) heroSourcesChip.textContent = `${count} ACTIVE`;
  if (heroSourcesMeta) {
    heroSourcesMeta.textContent =
      count === 0
        ? "No compatible Windows media sessions detected"
        : `${count} compatible ${count === 1 ? "session" : "sessions"} ready — click to manage`;
  }
  if (sourceMetaNote) {
    if (count === 0) {
      sourceMetaNote.textContent = "No compatible sessions detected.";
    } else if (state.selectedSourceId && track) {
      sourceMetaNote.textContent = `Pinned to ${track.sourceName} · ${count} active.`;
    } else if (track) {
      sourceMetaNote.textContent = `Auto following ${track.sourceName} · ${count} active.`;
    } else {
      sourceMetaNote.textContent = `${count} compatible ${count === 1 ? "session" : "sessions"} detected.`;
    }
  }

  stopPositionLoop();
  renderTimeline(track);
  maybeFetchLyricsForTrack(track, false);
  syncDisplayedLyrics(track);
  updateV45ActivityBars();
  if (track?.isPlaying) {
    positionFrameId = window.requestAnimationFrame(tickPosition);
  }
}

mediaSourceSelect?.addEventListener("change", () => {
  const val = mediaSourceSelect.value;
  void selectMediaSource(val === "auto" ? null : val);
});
refreshMediaButton?.addEventListener("click", () => void refreshMediaSources());
popoverRefreshSources?.addEventListener("click", () => void refreshMediaSources());

// ============================================================================
// LRCLIB Live Lyrics + Direction-Aware Motion + Full Lyrics View
// ============================================================================

function buildTrackKey(track: TrackSnapshot): string {
  const durationBucket = track.durationMs !== null ? Math.round(track.durationMs / 2000) : "none";
  return `${track.title.trim().toLowerCase()}|${track.artist.trim().toLowerCase()}|${durationBucket}`;
}

function setLyricsBadge(
  label: string,
  tone: "idle" | "synced" | "plain" | "error",
): void {
  const className =
    tone === "synced"
      ? "pill-badge is-accent"
      : tone === "plain"
        ? "pill-badge is-warn"
        : tone === "error"
          ? "pill-badge is-error"
          : "pill-badge";

  if (lyricsBadge) lyricsBadge.className = className;
  if (lyricsBadgeText) lyricsBadgeText.textContent = label;
  if (lyricsViewBadge) lyricsViewBadge.className = className;
  if (lyricsViewBadgeText) lyricsViewBadgeText.textContent = label;

  if (navLyricsBadge) {
    if (tone === "synced") {
      navLyricsBadge.hidden = false;
      navLyricsBadge.textContent = "LRC";
    } else if (tone === "plain") {
      navLyricsBadge.hidden = false;
      navLyricsBadge.textContent = "TXT";
    } else {
      navLyricsBadge.hidden = true;
    }
  }

  playerLyricsBtn?.classList.toggle("is-active-dot", tone === "synced");
}

function showLyricsEmpty(message: string): void {
  if (stageEmpty) stageEmpty.hidden = false;
  if (stageSynced) stageSynced.hidden = true;
  if (stagePlain) stagePlain.hidden = true;
  if (stageEmptyText) stageEmptyText.textContent = message;

  if (fullStageEmpty) fullStageEmpty.hidden = false;
  if (fullLyricsList) fullLyricsList.hidden = true;
  if (fullStagePlain) fullStagePlain.hidden = true;
  if (fullStageEmptyText) fullStageEmptyText.textContent = message;
}

function pushLiveOverlayLyrics(
  primaryLine: string,
  secondaryLine: string,
  lineContext?: Pick<OverlayLyrics, "previousLine" | "currentLine" | "nextLine">,
): void {
  if (!overlaySyncLive?.checked) return;
  const lyrics: OverlayLyrics = {
    primaryLine,
    secondaryLine,
    previousLine: lineContext?.previousLine ?? null,
    currentLine: lineContext?.currentLine ?? null,
    nextLine: lineContext?.nextLine ?? null,
  };
  const key = JSON.stringify(lyrics);
  if (key === lastOverlayKey) return;
  lastOverlayKey = key;
  void invoke<void>("set_live_overlay_lyrics", {
    lyrics,
  }).catch(() => {
    // Ignore when running outside Tauri during browser layout testing.
  });
}

function resetLiveOverlayToManual(): void {
  lastOverlayKey = "";
  void invoke("set_live_overlay_lyrics", { lyrics: null }).catch(() => {});
}

function findActiveLineIndex(lines: LyricLine[], positionMs: number): number | null {
  if (lines.length === 0) return null;
  let lo = 0;
  let hi = lines.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].timestampMs <= positionMs) lo = mid + 1;
    else hi = mid;
  }
  return lo === 0 ? null : lo - 1;
}

function triggerLyricStepMotion(direction: "forward" | "backward"): void {
  if (!stageSynced) return;
  stageSynced.classList.remove("is-step-forward", "is-step-backward");
  void stageSynced.offsetWidth;
  stageSynced.classList.add(direction === "backward" ? "is-step-backward" : "is-step-forward");
}

function scrollFullLyricIntoView(idx: number): void {
  const node = fullLyricLineNodes[idx];
  if (!node || !fullLyricsList) return;
  const top = node.offsetTop - fullLyricsList.clientHeight / 2 + node.clientHeight / 2;
  fullLyricsList.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
}

function buildFullLyricsList(lines: LyricLine[]): void {
  fullLyricLineNodes = [];
  if (!fullLyricsList) return;
  const frag = document.createDocumentFragment();
  for (const line of lines) {
    const row = document.createElement("div");
    row.className = "full-lyric-line is-upcoming";
    const ts = document.createElement("span");
    ts.className = "ts";
    ts.textContent = formatTime(line.timestampMs);
    const text = document.createElement("span");
    text.textContent = line.text || "♪";
    row.append(ts, text);
    frag.appendChild(row);
    fullLyricLineNodes.push(row);
  }
  fullLyricsList.replaceChildren(frag);
}

function syncDisplayedLyrics(track: TrackSnapshot | null): void {
  if (!track) return;
  const lyrics = currentLyrics;
  if (!lyrics || lyrics.kind !== "synced" || lyrics.lines.length === 0) return;

  const positionMs = computeLivePositionMs(track);
  const idx = findActiveLineIndex(lyrics.lines, positionMs);
  if (idx === lastActiveLineIdx) return;

  const previousIdx = lastActiveLineIdx;
  lastActiveLineIdx = idx;

  const prev = idx !== null && idx > 0 ? lyrics.lines[idx - 1].text : "";
  const active = idx !== null ? lyrics.lines[idx].text : "";
  const previousLine = idx !== null && idx > 0 ? lyrics.lines[idx - 1] : null;
  const currentLine = idx !== null ? lyrics.lines[idx] : null;
  const nextLine = idx !== null ? lyrics.lines[idx + 1] ?? null : lyrics.lines[0] ?? null;
  const next =
    idx !== null ? lyrics.lines[idx + 1]?.text ?? "" : lyrics.lines[0]?.text ?? "";

  if (stagePrevLine) stagePrevLine.textContent = prev;
  if (stageActiveLine) stageActiveLine.textContent = active || (idx === null ? "♪" : "…");
  if (stageNextLine) stageNextLine.textContent = next;

  if (heroTrackSnippet) {
    if (active) {
      heroTrackSnippet.hidden = false;
      heroTrackSnippet.textContent = `“${active}”`;
    } else {
      heroTrackSnippet.hidden = true;
    }
  }

  // Update full scrollable synced lyrics list
  for (let i = 0; i < fullLyricLineNodes.length; i++) {
    const node = fullLyricLineNodes[i];
    node.classList.toggle("is-past", idx !== null && i < idx);
    node.classList.toggle("is-active", idx === i);
    node.classList.toggle("is-upcoming", idx === null || i > idx);
  }
  if (activeView === "lyrics" && idx !== null) {
    scrollFullLyricIntoView(idx);
  }

  if (previousIdx !== "unset") {
    const direction =
      typeof previousIdx === "number" && typeof idx === "number" && idx < previousIdx
        ? "backward"
        : "forward";
    triggerLyricStepMotion(direction);
  }

  const toOverlayLine = (line: LyricLine | null): OverlayLyricLine | null =>
    line ? { text: line.text, timestampMs: line.timestampMs } : null;
  pushLiveOverlayLyrics(active || (idx === null ? track.title : ""), next, {
    previousLine: toOverlayLine(previousLine),
    currentLine: toOverlayLine(currentLine),
    nextLine: toOverlayLine(nextLine),
  });
}

function renderLyricsResult(result: LyricsResult, track: TrackSnapshot): void {
  currentLyrics = result;
  lastActiveLineIdx = "unset";

  const cacheLabel = result.fromCache ? "Cached" : "Live";
  const diffLabel =
    result.durationDiffMs !== null ? ` · Δ${(result.durationDiffMs / 1000).toFixed(1)}s` : "";
  const caption = `${result.source.displayName} · ${cacheLabel}${diffLabel} — ${result.source.licenseNote}`;

  if (lyricsCaptionText) lyricsCaptionText.textContent = caption;
  if (lyricsFullCaptionText) lyricsFullCaptionText.textContent = caption;
  if (lyricsFullSourceMeta) lyricsFullSourceMeta.textContent = `${result.source.displayName} · ${cacheLabel}${diffLabel}`;
  lyricsAttribution?.classList.toggle("is-synced", result.kind === "synced");
  lyricsFullAttribution?.classList.toggle("is-synced", result.kind === "synced");

  if (heroLyricsChip) heroLyricsChip.textContent = result.kind.toUpperCase();
  if (heroLyricsEyebrow) heroLyricsEyebrow.textContent = `${result.source.displayName} · ${cacheLabel}`;

  if (result.kind === "synced" && result.lines.length > 0) {
    setLyricsBadge("Synced", "synced");
    if (heroLyricsTitle) heroLyricsTitle.textContent = `${result.lines.length} synced lines`;
    if (heroLyricsMeta) {
      heroLyricsMeta.textContent = `${result.matchedTitle} — ${result.matchedArtist}`;
    }
    if (stageEmpty) stageEmpty.hidden = true;
    if (stagePlain) stagePlain.hidden = true;
    if (stageSynced) stageSynced.hidden = false;

    if (fullStageEmpty) fullStageEmpty.hidden = true;
    if (fullStagePlain) fullStagePlain.hidden = true;
    if (fullLyricsList) fullLyricsList.hidden = false;
    buildFullLyricsList(result.lines);

    syncDisplayedLyrics(track);
    updateV45ActivityBars();
    void refreshProviderStatus();
    return;
  }

  if (result.kind === "plain" && result.plainLyrics) {
    setLyricsBadge("Plain", "plain");
    if (heroLyricsTitle) heroLyricsTitle.textContent = "Plain lyrics loaded";
    if (heroLyricsMeta) heroLyricsMeta.textContent = "Unsynchronized fallback text available";
    if (heroTrackSnippet) heroTrackSnippet.hidden = true;

    if (stageEmpty) stageEmpty.hidden = true;
    if (stageSynced) stageSynced.hidden = true;
    if (stagePlain) stagePlain.hidden = false;
    if (stagePlainText) stagePlainText.textContent = result.plainLyrics;

    if (fullStageEmpty) fullStageEmpty.hidden = true;
    if (fullLyricsList) fullLyricsList.hidden = true;
    if (fullStagePlain) fullStagePlain.hidden = false;
    if (fullStagePlainText) fullStagePlainText.textContent = result.plainLyrics;

    const plainLines = result.plainLyrics
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    pushLiveOverlayLyrics(plainLines[0] ?? "", plainLines[1] ?? "");
    void refreshProviderStatus();
    return;
  }

  setLyricsBadge("Instrumental", "plain");
  if (heroLyricsTitle) heroLyricsTitle.textContent = "Instrumental track";
  if (heroLyricsMeta) heroLyricsMeta.textContent = "No lyrics required for this track";
  if (heroTrackSnippet) heroTrackSnippet.hidden = true;
  showLyricsEmpty("Instrumental track — no lyrics.");
  pushLiveOverlayLyrics("Instrumental", "");
  void refreshProviderStatus();
}

function formatLyricsError(error: unknown): { badge: string; message: string; isMiss: boolean } {
  const err = error as Partial<LyricsErrorPayload>;
  if (err && typeof err.kind === "string" && typeof err.message === "string") {
    switch (err.kind) {
      case "notFound":
        return { badge: "Not Found", message: err.message, isMiss: true };
      case "noMatchingCandidate":
        return { badge: "No Match", message: err.message, isMiss: true };
      case "rateLimited":
        return { badge: "Rate Limit", message: err.message, isMiss: false };
      default:
        return { badge: "Error", message: err.message, isMiss: false };
    }
  }
  return { badge: "Error", message: String(error), isMiss: false };
}

function maybeFetchLyricsForTrack(track: TrackSnapshot | null, forceRefresh: boolean): void {
  if (!track) {
    if (currentTrackKey !== null || forceRefresh) {
      lyricsRequestSeq += 1;
      currentTrackKey = null;
      currentLyrics = null;
      lastActiveLineIdx = "unset";
      fullLyricLineNodes = [];
      setLyricsBadge("Waiting", "idle");
      if (refreshLyricsButton) refreshLyricsButton.disabled = true;
      if (refreshLyricsFullBtn) refreshLyricsFullBtn.disabled = true;
      if (lyricsCaptionText) lyricsCaptionText.textContent = "Lyrics provider: LRCLIB (lrclib.net)";
      if (lyricsFullCaptionText) {
        lyricsFullCaptionText.textContent = "Lyrics provider: LRCLIB (lrclib.net)";
      }
      if (heroLyricsChip) heroLyricsChip.textContent = "LRCLIB";
      if (heroLyricsEyebrow) heroLyricsEyebrow.textContent = "Lyrics Sync";
      if (heroLyricsTitle) heroLyricsTitle.textContent = "Ready to synchronize";
      if (heroLyricsMeta) {
        heroLyricsMeta.textContent = "Automatic LRC lookup with plain fallback and local caching";
      }
      showLyricsEmpty("Play a song in a compatible Windows app to load synchronized lyrics.");
      if (overlaySyncLive?.checked) pushLiveOverlayLyrics("", "");
    }
    return;
  }

  const hasMeta = track.title.trim().length > 0 && track.artist.trim().length > 0;
  if (refreshLyricsButton) refreshLyricsButton.disabled = !hasMeta;
  if (refreshLyricsFullBtn) refreshLyricsFullBtn.disabled = !hasMeta;

  if (!hasMeta) {
    lyricsRequestSeq += 1;
    currentTrackKey = null;
    currentLyrics = null;
    lastActiveLineIdx = "unset";
    setLyricsBadge("No Meta", "idle");
    showLyricsEmpty("Waiting for track title and artist metadata.");
    if (overlaySyncLive?.checked) pushLiveOverlayLyrics("", "");
    return;
  }

  const key = buildTrackKey(track);
  if (!forceRefresh && key === currentTrackKey) return;

  currentTrackKey = key;
  currentLyrics = null;
  lastActiveLineIdx = "unset";
  fullLyricLineNodes = [];
  const seq = ++lyricsRequestSeq;

  setLyricsBadge("Searching", "idle");
  if (heroLyricsTitle) heroLyricsTitle.textContent = "Searching LRCLIB…";
  if (heroLyricsMeta) heroLyricsMeta.textContent = `${track.title} — ${track.artist}`;
  if (heroTrackSnippet) heroTrackSnippet.hidden = true;
  showLyricsEmpty("Searching LRCLIB for synchronized lyrics…");
  if (overlaySyncLive?.checked) pushLiveOverlayLyrics("", "");

  void invoke<LyricsResult>("fetch_lyrics", {
    title: track.title,
    artist: track.artist,
    album: track.album.trim() || null,
    durationMs: track.durationMs,
    forceRefresh,
  })
    .then((result) => {
      if (seq !== lyricsRequestSeq) return;
      renderLyricsResult(result, latestMediaState?.track ?? track);
    })
    .catch((error: unknown) => {
      if (seq !== lyricsRequestSeq) return;
      const { badge, message, isMiss } = formatLyricsError(error);
      setLyricsBadge(badge, isMiss ? "idle" : "error");
      if (heroLyricsTitle) heroLyricsTitle.textContent = badge;
      if (heroLyricsMeta) heroLyricsMeta.textContent = message;
      showLyricsEmpty(message);
      if (lyricsCaptionText) lyricsCaptionText.textContent = "LRCLIB · No matching lyrics cached";
      if (lyricsFullCaptionText) {
        lyricsFullCaptionText.textContent = "LRCLIB · No matching lyrics cached";
      }
      if (overlaySyncLive?.checked) pushLiveOverlayLyrics("", "");
    });
}

refreshLyricsButton?.addEventListener("click", () => {
  maybeFetchLyricsForTrack(latestMediaState?.track ?? null, true);
});
refreshLyricsFullBtn?.addEventListener("click", () => {
  maybeFetchLyricsForTrack(latestMediaState?.track ?? null, true);
});

overlaySyncLive?.addEventListener("change", () => {
  if (overlaySyncLive.checked) {
    lastOverlayKey = "";
    lastActiveLineIdx = "unset";
    const track = latestMediaState?.track ?? null;
    if (currentLyrics && track) {
      renderLyricsResult(currentLyrics, track);
    } else {
      pushLiveOverlayLyrics("", "");
    }
  } else {
    resetLiveOverlayToManual();
  }
});

// ============================================================================
// Initialize App
// ============================================================================

async function initializeMediaState(): Promise<void> {
  await listen<MediaStatePayload>("media-state-updated", (event) => {
    renderMediaState(event.payload);
  });
  renderMediaState(await invoke<MediaStatePayload>("get_media_state"));
}

void initializeMediaState().catch((error: unknown) => {
  if (headerStatusText) headerStatusText.textContent = `Media unavailable: ${String(error)}`;
  headerStatus?.classList.add("is-error");
});

void refreshProviderStatus();
