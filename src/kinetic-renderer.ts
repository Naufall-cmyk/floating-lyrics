import type {
  KineticSettings,
  OverlayLyrics,
  OverlayRenderer,
} from "./overlay-types";

type Composition = "single" | "stacked" | "offset" | "wide" | "sparse";
type Entrance = "fade" | "scale" | "rise" | "slide" | "blur";

export interface KineticRenderer extends OverlayRenderer {
  preview(lyrics: OverlayLyrics, composition: Composition): void;
  setSettings(settings: KineticSettings): void;
  dispose(): void;
}

const COMPOSITIONS: Composition[] = ["single", "stacked", "offset", "wide", "sparse"];
const ENTRANCES: Entrance[] = ["scale", "rise", "slide", "blur", "fade"];
const EASINGS: Record<KineticSettings["easing"], string> = {
  snappy: "cubic-bezier(0.22, 1, 0.36, 1)",
  smooth: "cubic-bezier(0.4, 0, 0.2, 1)",
  linear: "linear",
};

function isComposition(value: string | undefined): value is Composition {
  return value === "single" ||
    value === "stacked" ||
    value === "offset" ||
    value === "wide" ||
    value === "sparse";
}

function svgElement(name: string): SVGElement {
  return document.createElementNS("http://www.w3.org/2000/svg", name);
}

function starburstPath(): string {
  const points: string[] = [];
  for (let index = 0; index < 16; index++) {
    const angle = (Math.PI * index) / 8 - Math.PI / 2;
    const radius = index % 2 === 0 ? 39 : 15;
    const x = (50 + Math.cos(angle) * radius).toFixed(1);
    const y = (50 + Math.sin(angle) * radius).toFixed(1);
    points.push(`${index === 0 ? "M" : "L"}${x} ${y}`);
  }
  return `${points.join(" ")} Z`;
}

function currentLyricText(lyrics: OverlayLyrics): string {
  const hasLineContext =
    lyrics.currentLine !== null ||
    lyrics.previousLine !== null ||
    lyrics.nextLine !== null;
  return lyrics.currentLine?.text ?? (hasLineContext ? "" : lyrics.primaryLine);
}

export function createKineticRenderer(
  root: HTMLElement,
  initialSettings: KineticSettings,
): KineticRenderer {
  const layer = document.createElement("div");
  layer.className = "kinetic-layer";
  layer.setAttribute("aria-hidden", "true");
  const accentLayer = document.createElement("div");
  accentLayer.className = "kinetic-accent-layer";
  const compositionLayer = document.createElement("div");
  compositionLayer.className = "kinetic-composition-layer";
  layer.append(accentLayer, compositionLayer);
  root.appendChild(layer);

  let settings = initialSettings;
  let sequence = 0;
  let viewportScale = 1;
  let effectiveDurationMs = initialSettings.durationMs;
  let currentComposition: HTMLElement | null = null;
  let lastLyrics: OverlayLyrics | null = null;
  const pendingExits = new Map<HTMLElement, number>();
  const reduceMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

  function applySettings(): void {
    layer.dataset.preset = settings.preset;
    layer.dataset.motionStyle = settings.motionStyle;
    layer.dataset.typography = settings.typography;
    layer.dataset.outline = settings.outline;
    layer.classList.toggle("is-reduced-motion", settings.reducedMotion || reduceMotionQuery.matches);
    layer.classList.toggle("is-static-motion", settings.amplitude === 0);
    effectiveDurationMs = Math.round(settings.durationMs * 100 / settings.speed);
    layer.style.setProperty("--kinetic-duration", `${effectiveDurationMs}ms`);
    layer.style.setProperty(
      "--kinetic-continuous-duration",
      `${Math.round(2600 * 100 / settings.speed)}ms`,
    );
    layer.style.setProperty("--kinetic-easing", EASINGS[settings.easing]);
    layer.style.setProperty("--kinetic-intensity", String(settings.intensity / 100));
    layer.style.setProperty("--kinetic-distance", `${settings.intensity * 0.3 * viewportScale}px`);
    layer.style.setProperty(
      "--kinetic-exit-distance",
      `${-settings.intensity * 0.105 * viewportScale}px`,
    );
    layer.style.setProperty("--kinetic-start-scale", String(1 - settings.intensity * 0.0035));
    layer.style.setProperty(
      "--kinetic-blur",
      `${(1 + settings.intensity * 0.07) * viewportScale}px`,
    );
    layer.style.setProperty("--kinetic-base-font", `${settings.fontSize * viewportScale}px`);
    layer.style.setProperty("--kinetic-font-weight", String(settings.fontWeight));
    layer.style.setProperty("--kinetic-padding", `${20 * viewportScale}px`);
    layer.style.setProperty("--kinetic-gap", `${12 * viewportScale}px`);
    layer.style.setProperty("--kinetic-row-gap", `${8 * viewportScale}px`);
    layer.style.setProperty("--kinetic-accent-size", `${36 * viewportScale}px`);
    layer.style.setProperty("--kinetic-outline-width", `${1.4 * viewportScale}px`);
    layer.style.setProperty("--kinetic-explosive-outline-width", `${2 * viewportScale}px`);
  }

  function fitComposition(element: HTMLElement): void {
    element.style.fontSize = "";
    let fontSize = Number.parseFloat(window.getComputedStyle(element).fontSize);
    if (!Number.isFinite(fontSize) || fontSize <= 0) return;

    for (let attempt = 0; attempt < 8; attempt++) {
      const widthRatio = element.scrollWidth > element.clientWidth
        ? element.clientWidth / element.scrollWidth
        : 1;
      const heightRatio = element.scrollHeight > element.clientHeight
        ? element.clientHeight / element.scrollHeight
        : 1;
      const ratio = Math.min(widthRatio, heightRatio);
      if (ratio >= 0.995) break;
      fontSize = Math.max(8, fontSize * ratio * 0.98);
      element.style.fontSize = `${fontSize}px`;
    }
  }

  function updateResponsiveScale(width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    viewportScale = Math.min(width / 900, height / 150);
    applySettings();
    if (currentComposition) {
      currentComposition
        .querySelectorAll<HTMLElement>(".kinetic-word-slot")
        .forEach((slot, index) => configureWordMotion(slot, index, sequence - 1));
      fitComposition(currentComposition);
    }
    const accent = accentLayer.querySelector<HTMLElement>(".kinetic-accent-holder");
    if (accent) configureAccentMotion(accent, Number(accent.dataset.sequence ?? 0));
  }

  function configureWordMotion(slot: HTMLElement, index: number, sequenceIndex: number): void {
    const amplitude = settings.amplitude / 100;
    const duration = 2600 * 100 / settings.speed;
    const variant = index % 5;
    const factor = [0.82, 0.94, 1, 1.12, 1.24][(index + sequenceIndex) % 5];
    const shiftX = ((index + sequenceIndex) % 3 - 1) * 5 * viewportScale * amplitude;
    const shiftY = ((index * 2 + sequenceIndex) % 3 - 1) * 4 * viewportScale * amplitude;
    const motionX = (variant - 2) * 3.2 * viewportScale * amplitude;
    const motionY = (index % 2 === 0 ? -1 : 1) * (4 + variant) * viewportScale * amplitude;
    const rotation = ((variant % 3) - 1) * 2.4 * amplitude;
    const motionScale = 1 + ((variant % 3) - 1) * 0.035 * amplitude;
    slot.style.translate = `${shiftX}px ${shiftY}px`;
    slot.style.setProperty("--motion-x", `${motionX}px`);
    slot.style.setProperty("--motion-y", `${motionY}px`);
    slot.style.setProperty("--motion-rotation", `${rotation}deg`);
    slot.style.setProperty("--motion-scale", String(motionScale));
    slot.style.setProperty("--motion-pulse-scale", String(1 + (0.035 + variant * 0.012) * amplitude));
    slot.style.animationDuration = `${duration * factor}ms`;
    slot.style.animationDelay = `${((index + sequenceIndex) % 5) * 0.16}s`;
  }

  function configureAccentMotion(holder: HTMLElement, index: number): void {
    const amplitude = settings.amplitude / 100;
    const variant = index % 4;
    const x = (variant % 2 === 0 ? -1 : 1) * 5 * viewportScale * amplitude;
    const y = (variant < 2 ? 1 : -1) * 6 * viewportScale * amplitude;
    holder.style.setProperty("--accent-x", `${x}px`);
    holder.style.setProperty("--accent-y", `${y}px`);
    holder.style.setProperty("--accent-rotation", `${(variant - 1.5) * 5 * amplitude}deg`);
    holder.style.setProperty("--motion-pulse-scale", String(1 + (0.035 + variant * 0.012) * amplitude));
    holder.style.animationDuration = `${(2600 * 100 / settings.speed) * (0.9 + variant * 0.08)}ms`;
    holder.style.animationDelay = `${variant * 0.2}s`;
  }

  function clearPendingExits(): void {
    for (const [element, timeout] of pendingExits) {
      window.clearTimeout(timeout);
      element.remove();
    }
    pendingExits.clear();
  }

  function appendAccent(index: number, composition: Composition): void {
    accentLayer.replaceChildren();
    if (!settings.accents) return;

    const holder = document.createElement("div");
    holder.className = "kinetic-accent-holder";
    holder.dataset.position = ["top-left", "top-right", "bottom-right", "bottom-left"][index % 4];
    holder.dataset.sequence = String(index);
    configureAccentMotion(holder, index);

    const svg = svgElement("svg");
    svg.setAttribute("viewBox", "0 0 100 100");
    svg.setAttribute("focusable", "false");
    svg.classList.add("kinetic-accent");
    svg.dataset.shape = ["burst", "asterisk", "lines", "circle"][index % 4];
    svg.dataset.composition = composition;

    switch (svg.dataset.shape) {
      case "burst": {
        const path = svgElement("path");
        path.setAttribute("d", starburstPath());
        svg.appendChild(path);
        break;
      }
      case "asterisk": {
        const path = svgElement("path");
        path.setAttribute("d", "M50 17v66M21 33l58 34M21 67l58-34");
        svg.appendChild(path);
        break;
      }
      case "lines": {
        const horizontal = svgElement("path");
        horizontal.setAttribute("d", "M17 38h66M17 62h42");
        const vertical = svgElement("path");
        vertical.setAttribute("d", "M70 55l12 7-12 7");
        svg.append(horizontal, vertical);
        break;
      }
      default: {
        const ring = svgElement("circle");
        ring.setAttribute("cx", "50");
        ring.setAttribute("cy", "50");
        ring.setAttribute("r", "32");
        const dot = svgElement("circle");
        dot.setAttribute("cx", "50");
        dot.setAttribute("cy", "50");
        dot.setAttribute("r", "4");
        svg.append(ring, dot);
      }
    }
    holder.appendChild(svg);
    accentLayer.appendChild(holder);
  }

  function splitRows(words: string[]): string[][] {
    if (words.length < 2) return [words];
    const rowCount = Math.min(3, Math.max(2, Math.ceil(words.length / 3)));
    const rowSize = Math.ceil(words.length / rowCount);
    const rows: string[][] = [];
    for (let index = 0; index < words.length; index += rowSize) {
      rows.push(words.slice(index, index + rowSize));
    }
    return rows;
  }

  function createWord(word: string, index: number, count: number, entrance: Entrance): HTMLElement {
    const slot = document.createElement("span");
    slot.className = "kinetic-word-slot";
    const scale = index === 0 || index === count - 1 ? 0.78 : 1;
    slot.style.fontSize = `${scale}em`;
    configureWordMotion(slot, index, sequence - 1);

    const text = document.createElement("span");
    text.className = "kinetic-word";
    const outline = settings.outline === "outline" ||
      (settings.outline === "mixed" && index % 3 === 1);
    text.classList.add(outline ? "is-outline" : "is-solid");
    if (index === count - 1 && count > 2) text.classList.add("is-emphasis");
    text.style.setProperty("--kinetic-motion", `kinetic-${entrance}-in`);
    const slideDirection = (index + sequence) % 2 === 0 ? -1 : 1;
    text.style.setProperty(
      "--kinetic-slide-from",
      `${slideDirection * settings.intensity * 0.3 * viewportScale}px`,
    );
    text.style.animationDelay = `${Math.round(index * 48 * (settings.intensity / 100))}ms`;
    text.textContent = word;
    slot.appendChild(text);
    return slot;
  }

  function createComposition(
    lyrics: OverlayLyrics,
    composition: Composition,
    index: number,
  ): HTMLElement {
    const currentText = currentLyricText(lyrics);
    const nextText = lyrics.nextLine?.text ?? lyrics.secondaryLine;
    const isPause = !currentText.trim();
    const layout = isPause ? "sparse" : composition;
    const currentWords = currentText.trim().split(/\s+/).filter(Boolean);
    const nextWords = nextText.trim().split(/\s+/).filter(Boolean);
    const words = currentWords;
    const entrance = ENTRANCES[index % ENTRANCES.length];
    const element = document.createElement("div");
    element.className = `kinetic-composition is-entering layout-${layout}`;
    element.dataset.layout = layout;
    element.dataset.anchor = ["center", "upper", "left", "right", "lower"][index % 5];

    if (layout === "stacked") {
      let wordIndex = 0;
      for (const rowWords of splitRows(words)) {
        const row = document.createElement("div");
        row.className = "kinetic-word-row";
        rowWords.forEach((word, rowIndex) => {
          row.appendChild(createWord(word, wordIndex + rowIndex, words.length, entrance));
        });
        wordIndex += rowWords.length;
        element.appendChild(row);
      }
    } else {
      words.forEach((word, wordIndex) => {
        element.appendChild(createWord(word, wordIndex, words.length, entrance));
      });
    }

    if (layout === "single" && currentWords.length > 0) {
      const heroIndex = Math.floor((currentWords.length - 1) / 2);
      const hero = element.querySelectorAll<HTMLElement>(".kinetic-word-slot")[heroIndex];
      if (hero) {
        hero.classList.add("is-hero");
        hero.style.fontSize = settings.preset === "explosive" ? "1.7em" : "1.45em";
      }
    }

    if (layout === "offset" && nextWords.length > 0) {
      const supporting = document.createElement("span");
      supporting.className = "kinetic-supporting-line";
      supporting.textContent = nextWords.slice(0, 5).join(" ");
      element.appendChild(supporting);
    }
    if (layout === "sparse" && currentWords.length === 0) {
      element.classList.add("is-empty-pause");
      element.classList.remove("is-entering");
    }
    return element;
  }

  function renderComposition(lyrics: OverlayLyrics, forced?: Composition): void {
    lastLyrics = lyrics;
    clearPendingExits();
    const currentText = currentLyricText(lyrics);
    const composition = forced ??
      (settings.layout === "auto"
        ? COMPOSITIONS[sequence % COMPOSITIONS.length]
        : settings.layout);
    const entranceIndex = sequence;
    sequence += 1;
    appendAccent(entranceIndex, composition);
    const next = createComposition(lyrics, composition, entranceIndex);
    compositionLayer.appendChild(next);
    fitComposition(next);

    if (currentComposition) {
      const exiting = currentComposition;
      exiting.classList.remove("is-entering");
      exiting.classList.add("is-exiting");
      const cleanup = (event?: AnimationEvent): void => {
        if (event && (event.target !== exiting || event.animationName !== "kinetic-exit")) return;
        const timeout = pendingExits.get(exiting);
        if (timeout !== undefined) window.clearTimeout(timeout);
        pendingExits.delete(exiting);
        exiting.removeEventListener("animationend", cleanup);
        exiting.remove();
      };
      exiting.addEventListener("animationend", cleanup);
      pendingExits.set(
        exiting,
        window.setTimeout(
          cleanup,
          settings.reducedMotion || reduceMotionQuery.matches ? 0 : effectiveDurationMs + 120,
        ),
      );
    }
    currentComposition = next;
    if (!currentText.trim()) next.dataset.layout = "sparse";
  }

  applySettings();
  const resizeObserver = new ResizeObserver(() => {
    const bounds = root.getBoundingClientRect();
    updateResponsiveScale(bounds.width, bounds.height);
  });
  resizeObserver.observe(root);
  const initialBounds = root.getBoundingClientRect();
  updateResponsiveScale(initialBounds.width, initialBounds.height);

  return {
    render(lyrics: OverlayLyrics): void {
      renderComposition(lyrics);
    },
    preview(lyrics: OverlayLyrics, composition: Composition): void {
      renderComposition(lyrics, composition);
    },
    setSettings(nextSettings: KineticSettings): void {
      settings = nextSettings;
      applySettings();
      if (lastLyrics) {
        const layout = currentComposition?.dataset.layout;
        const composition = settings.layout === "auto"
          ? isComposition(layout) ? layout : undefined
          : settings.layout;
        renderComposition(lastLyrics, composition);
      }
    },
    dispose(): void {
      resizeObserver.disconnect();
      clearPendingExits();
      currentComposition = null;
      lastLyrics = null;
      layer.remove();
    },
  };
}
