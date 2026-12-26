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
