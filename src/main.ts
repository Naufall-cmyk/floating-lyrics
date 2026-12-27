import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

const stage = document.querySelector<HTMLElement>("#lyrics-stage");
const fontFamily = document.querySelector<HTMLSelectElement>("#font-family");
const fontSize = document.querySelector<HTMLInputElement>("#font-size");
const fontSizeValue = document.querySelector<HTMLOutputElement>("#font-size-value");
const backdropOpacity = document.querySelector<HTMLInputElement>("#background-opacity");
const opacityValue = document.querySelector<HTMLOutputElement>("#opacity-value");

function updateRangeProgress(input: HTMLInputElement): void {
  const minimum = Number(input.min);
  const maximum = Number(input.max);
  const progress = ((Number(input.value) - minimum) / (maximum - minimum)) * 100;
  input.style.setProperty("--range-progress", `${progress}%`);
}

if (fontSize) updateRangeProgress(fontSize);
if (backdropOpacity) updateRangeProgress(backdropOpacity);

fontFamily?.addEventListener("change", () => {
  if (stage) stage.dataset.font = fontFamily.value;
});

fontSize?.addEventListener("input", () => {
  updateRangeProgress(fontSize);
  if (stage) stage.style.setProperty("--preview-font-size", `${fontSize.value}px`);
  if (fontSizeValue) fontSizeValue.textContent = `${fontSize.value} px`;
});

backdropOpacity?.addEventListener("input", () => {
  updateRangeProgress(backdropOpacity);
  if (stage) stage.style.setProperty("--preview-backdrop-opacity", `${Number(backdropOpacity.value) / 100}`);
  if (opacityValue) opacityValue.textContent = `${backdropOpacity.value}%`;
});

document.querySelectorAll<HTMLButtonElement>(".align-button").forEach((button) => {
  button.addEventListener("click", () => {
    const alignment = button.dataset.align;
    if (stage && alignment) stage.dataset.align = alignment;

    document.querySelectorAll<HTMLButtonElement>(".align-button").forEach((item) => {
      const selected = item === button;
      item.classList.toggle("is-selected", selected);
      item.setAttribute("aria-pressed", String(selected));
    });
  });
});

const navLinks = [...document.querySelectorAll<HTMLAnchorElement>(".nav-link")];

function syncActiveNavigation(): void {
  const activeHash = window.location.hash || "#overview";
  navLinks.forEach((link) => {
    const selected = link.hash === activeHash;
    link.classList.toggle("is-active", selected);
    if (selected) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
}

document.querySelectorAll<HTMLAnchorElement>('a[href^="#"]').forEach((link) => {
  link.addEventListener("click", () => {
    window.setTimeout(syncActiveNavigation);
  });
});

window.addEventListener("hashchange", syncActiveNavigation);
syncActiveNavigation();

const overlayStatus = document.querySelector<HTMLElement>("#overlay-status");
const showOverlayButton = document.querySelector<HTMLButtonElement>("#show-overlay");
const hideOverlayButton = document.querySelector<HTMLButtonElement>("#hide-overlay");

interface OverlaySettings {
  primaryLine: string;
  secondaryLine: string;
  x: number;
  y: number;
  width: number;
  height: number;
  clickThrough: boolean;
  alwaysOnTop: boolean;
}

function setOverlayStatus(message: string, isError = false): void {
  if (!overlayStatus) return;
  overlayStatus.textContent = message;
  overlayStatus.classList.toggle("is-error", isError);
}

function readOverlaySettings(): OverlaySettings {
  return {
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
  const setInputValue = (selector: string, value: string | number): void => {
    const input = document.querySelector<HTMLInputElement>(selector);
    if (input) input.value = String(value);
  };
  setInputValue("#overlay-x", settings.x);
  setInputValue("#overlay-y", settings.y);
  setInputValue("#overlay-width", settings.width);
  setInputValue("#overlay-height", settings.height);

  const clickThrough = document.querySelector<HTMLInputElement>("#overlay-click-through");
  if (clickThrough) clickThrough.checked = settings.clickThrough;
  const alwaysOnTop = document.querySelector<HTMLInputElement>("#overlay-always-on-top");
  if (alwaysOnTop) alwaysOnTop.checked = settings.alwaysOnTop;

  if (includeLyrics) {
    setInputValue("#overlay-line-1", settings.primaryLine);
    setInputValue("#overlay-line-2", settings.secondaryLine);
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
  setOverlayStatus(`Could not load overlay settings: ${String(error)}`, true);
  throw error;
});
void settingsReady.catch(() => {});

async function applyOverlaySettings(show: boolean): Promise<void> {
  const button = show ? showOverlayButton : null;
  if (button) button.disabled = true;
  try {
    const command = show ? "show_overlay" : "update_overlay_settings";
    await invoke(command, { settings: readOverlaySettings() });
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

["#overlay-x", "#overlay-y", "#overlay-width", "#overlay-height", "#overlay-click-through", "#overlay-always-on-top"]
  .forEach((selector) => {
    document.querySelector<HTMLInputElement>(selector)?.addEventListener("change", queueSettingsUpdate);
  });

showOverlayButton?.addEventListener("click", async () => {
  try {
    await settingsReady;
    await settingsUpdateQueue;
    await applyOverlaySettings(true);
  } catch (error) {
    setOverlayStatus(`Could not apply overlay settings: ${String(error)}`, true);
  }
});

hideOverlayButton?.addEventListener("click", async () => {
  hideOverlayButton.disabled = true;
  try {
    await invoke("hide_overlay");
    setOverlayStatus("Overlay hidden");
  } catch (error) {
    setOverlayStatus(`Could not hide overlay: ${String(error)}`, true);
  } finally {
    hideOverlayButton.disabled = false;
  }
});

// Windows GSMTC real media session integration
type PlaybackStatus =
  | "closed"
  | "opened"
  | "changing"
  | "stopped"
  | "playing"
  | "paused"
  | "unknown";

type MediaKind = "music" | "video" | "image" | "unknown";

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

const systemState = document.querySelector<HTMLElement>("#system-state");
const systemStateLabel = document.querySelector<HTMLElement>("#system-state-label");
const mediaStatus = document.querySelector<HTMLElement>("#media-status");
const mediaStatusText = document.querySelector<HTMLElement>("#media-status-text");
const albumArt = document.querySelector<HTMLElement>("#album-art");
const trackTitle = document.querySelector<HTMLElement>("#track-title");
const trackSubtitle = document.querySelector<HTMLElement>("#track-subtitle");
const timelineFill = document.querySelector<HTMLElement>("#timeline-fill");
const trackPosition = document.querySelector<HTMLElement>("#track-position");
const trackDuration = document.querySelector<HTMLElement>("#track-duration");
const mediaSourceSelect = document.querySelector<HTMLSelectElement>("#media-source-select");
const refreshMediaButton = document.querySelector<HTMLButtonElement>("#refresh-media-sources");
const sourceMetaNote = document.querySelector<HTMLElement>("#source-meta-note");
const mediaEventDot = document.querySelector<HTMLElement>("#media-event-dot");
const mediaLastEvent = document.querySelector<HTMLElement>("#media-last-event");
const mediaKindLabel = document.querySelector<HTMLElement>("#media-kind-label");

let latestMediaState: MediaStatePayload | null = null;
let lastOptionsSignature = "";
let positionFrameId: number | null = null;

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

function computeLivePositionMs(track: TrackSnapshot): number {
  let position = track.positionMs;
  if (track.isPlaying && track.lastUpdatedTimeMs !== null) {
    const elapsed = Math.max(0, Date.now() - track.lastUpdatedTimeMs);
    const rate = Number.isFinite(track.playbackRate) && track.playbackRate > 0 ? track.playbackRate : 1;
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
    return;
  }

  const pos = computeLivePositionMs(track);
  if (trackPosition) trackPosition.textContent = formatTime(pos);
  if (trackDuration) {
    trackDuration.textContent = track.durationMs !== null ? formatTime(track.durationMs) : "—:—";
  }
  if (timelineFill) {
    const percent =
      track.durationMs !== null && track.durationMs > 0
        ? Math.min(100, Math.max(0, (pos / track.durationMs) * 100))
        : 0;
    timelineFill.style.width = `${percent.toFixed(2)}%`;
  }
}

function tickPosition(): void {
  positionFrameId = null;
  const track = latestMediaState?.track ?? null;
  renderTimeline(track);
  if (track?.isPlaying) {
    positionFrameId = window.requestAnimationFrame(tickPosition);
  }
}

function syncSourceSelector(state: MediaStatePayload): void {
  if (!mediaSourceSelect) return;

  const signature = state.sessions
    .map((session) => `${session.id}|${session.displayName}|${session.playbackStatus}|${session.isCurrent ? 1 : 0}`)
    .join(";;");

  if (signature !== lastOptionsSignature) {
    lastOptionsSignature = signature;
    const fragment = document.createDocumentFragment();

    const autoOption = document.createElement("option");
    autoOption.value = "auto";
    autoOption.textContent = "Auto (current session)";
    fragment.appendChild(autoOption);

    for (const session of state.sessions) {
      const option = document.createElement("option");
      option.value = session.id;
      const status = formatPlaybackStatus(session.playbackStatus);
      const currentTag = session.isCurrent ? " · Current" : "";
      option.textContent = `${session.displayName} — ${status}${currentTag}`;
      fragment.appendChild(option);
    }

    mediaSourceSelect.replaceChildren(fragment);
  }

  const targetValue = state.selectedSourceId ?? "auto";
  if (mediaSourceSelect.value !== targetValue) {
    mediaSourceSelect.value = targetValue;
  }
  mediaSourceSelect.disabled = !state.supported;
}

function renderMediaState(state: MediaStatePayload): void {
  latestMediaState = state;
  syncSourceSelector(state);

  const track = state.track;
  const isPlaying = Boolean(track?.isPlaying);
  const isPaused = track?.playbackStatus === "paused";
  const hasError = Boolean(state.error);

  mediaStatus?.classList.toggle("is-playing", isPlaying && !hasError);
  mediaStatus?.classList.toggle("is-paused", isPaused && !hasError);
  mediaStatus?.classList.toggle("is-error", hasError);
  systemState?.classList.toggle("is-playing", isPlaying && !hasError);
  systemState?.classList.toggle("is-paused", isPaused && !hasError);
  systemState?.classList.toggle("is-error", hasError);
  albumArt?.classList.toggle("is-playing", isPlaying && !hasError);
  mediaEventDot?.classList.toggle("is-playing", isPlaying && !hasError);
  mediaEventDot?.classList.toggle("is-paused", isPaused && !hasError);

  if (hasError) {
    if (mediaStatusText) mediaStatusText.textContent = state.error ?? "GSMTC unavailable";
    if (systemStateLabel) systemStateLabel.textContent = "MEDIA ERROR";
  } else if (track) {
    const label = `${track.sourceName} · ${formatPlaybackStatus(track.playbackStatus)}`;
    if (mediaStatusText) mediaStatusText.textContent = label;
    if (systemStateLabel) systemStateLabel.textContent = formatPlaybackStatus(track.playbackStatus).toUpperCase();
  } else if (!state.available) {
    if (mediaStatusText) mediaStatusText.textContent = "Connecting to Windows media…";
    if (systemStateLabel) systemStateLabel.textContent = "CONNECTING";
  } else {
    if (mediaStatusText) mediaStatusText.textContent = "No active media session";
    if (systemStateLabel) systemStateLabel.textContent = "STANDING BY";
  }

  if (track) {
    if (trackTitle) trackTitle.textContent = track.title.trim() || "Untitled media";
    const metaParts = [track.artist.trim(), track.album.trim()].filter((part) => part.length > 0);
    if (trackSubtitle) {
      trackSubtitle.textContent =
        metaParts.length > 0 ? metaParts.join(" · ") : `${track.sourceName} · No artist or album metadata`;
    }
  } else {
    if (trackTitle) trackTitle.textContent = "Nothing playing just yet";
    if (trackSubtitle) {
      trackSubtitle.textContent = hasError
        ? "Check Windows media controls availability"
        : "Play media in a compatible Windows app to connect";
    }
  }

  if (sourceMetaNote) {
    const count = state.sessions.length;
    if (count === 0) {
      sourceMetaNote.textContent = "No compatible sessions detected";
    } else if (state.selectedSourceId && track) {
      sourceMetaNote.textContent = `Pinned to ${track.sourceName} · ${count} active`;
    } else if (track) {
      sourceMetaNote.textContent = `Auto: ${track.sourceName} · ${count} active`;
    } else {
      sourceMetaNote.textContent = `${count} compatible ${count === 1 ? "session" : "sessions"}`;
    }
  }

  if (mediaLastEvent) {
    mediaLastEvent.textContent = formatEventLabel(state.lastEvent);
  }
  if (mediaKindLabel) {
    if (!track) {
      mediaKindLabel.textContent = state.sessions.length > 0 ? `${state.sessions.length} READY` : "—";
    } else {
      const seekLabel = track.canSeek ? "SEEKABLE" : "NO SEEK";
      mediaKindLabel.textContent = `${track.mediaType.toUpperCase()} · ${seekLabel}`;
    }
  }

  stopPositionLoop();
  renderTimeline(track);
  if (track?.isPlaying) {
    positionFrameId = window.requestAnimationFrame(tickPosition);
  }
}

mediaSourceSelect?.addEventListener("change", async () => {
  const selected = mediaSourceSelect.value;
  mediaSourceSelect.disabled = true;
  try {
    const updated = await invoke<MediaStatePayload>("select_media_source", {
      sourceId: selected === "auto" ? null : selected,
    });
    renderMediaState(updated);
  } catch (error) {
    if (mediaStatusText) mediaStatusText.textContent = `Could not switch source: ${String(error)}`;
    mediaStatus?.classList.add("is-error");
  } finally {
    mediaSourceSelect.disabled = false;
  }
});

refreshMediaButton?.addEventListener("click", async () => {
  refreshMediaButton.disabled = true;
  try {
    const updated = await invoke<MediaStatePayload>("refresh_media_sources");
    renderMediaState(updated);
  } catch (error) {
    if (mediaStatusText) mediaStatusText.textContent = `Could not refresh sources: ${String(error)}`;
    mediaStatus?.classList.add("is-error");
  } finally {
    refreshMediaButton.disabled = false;
  }
});

async function initializeMediaState(): Promise<void> {
  await listen<MediaStatePayload>("media-state-updated", (event) => {
    renderMediaState(event.payload);
  });
  renderMediaState(await invoke<MediaStatePayload>("get_media_state"));
}

void initializeMediaState().catch((error: unknown) => {
  if (mediaStatusText) mediaStatusText.textContent = `Could not load media state: ${String(error)}`;
  mediaStatus?.classList.add("is-error");
});
