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
  let currentComposition: HTMLElement | null = null;
  let lastLyrics: OverlayLyrics | null = null;
  const pendingExits = new Map<HTMLElement, number>();
  const reduceMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

  function applySettings(): void {
    layer.dataset.preset = settings.preset;
    layer.classList.toggle("is-reduced-motion", settings.reducedMotion || reduceMotionQuery.matches);
    layer.style.setProperty("--kinetic-duration", `${settings.durationMs}ms`);
    layer.style.setProperty("--kinetic-easing", EASINGS[settings.easing]);
    layer.style.setProperty("--kinetic-intensity", String(settings.intensity / 100));
    layer.style.setProperty("--kinetic-distance", `${settings.intensity * 0.3}px`);
    layer.style.setProperty("--kinetic-exit-distance", `${-settings.intensity * 0.105}px`);
    layer.style.setProperty("--kinetic-start-scale", String(1 - settings.intensity * 0.0035));
    layer.style.setProperty("--kinetic-blur", `${1 + settings.intensity * 0.07}px`);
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

    const svg = svgElement("svg");
    svg.setAttribute("viewBox", "0 0 100 100");
    svg.setAttribute("focusable", "false");
    svg.classList.add("kinetic-accent");
    svg.dataset.shape = ["burst", "asterisk", "lines", "circle"][index % 4];
    svg.dataset.position = ["top-left", "top-right", "bottom-right", "bottom-left"][index % 4];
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
    accentLayer.appendChild(svg);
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
    slot.style.setProperty("--word-shift-x", `${((index + sequence) % 3 - 1) * 5}px`);
    slot.style.setProperty("--word-shift-y", `${((index * 2 + sequence) % 3 - 1) * 4}px`);

    const text = document.createElement("span");
    text.className = "kinetic-word";
    text.classList.add(index % 3 === 1 ? "is-outline" : "is-solid");
    if (index === count - 1 && count > 2) text.classList.add("is-emphasis");
    text.style.setProperty("--kinetic-motion", `kinetic-${entrance}-in`);
    const slideDirection = (index + sequence) % 2 === 0 ? -1 : 1;
    text.style.setProperty(
      "--kinetic-slide-from",
      `${slideDirection * settings.intensity * 0.3}px`,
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
    const composition = forced ?? COMPOSITIONS[sequence % COMPOSITIONS.length];
    const entranceIndex = sequence;
    sequence += 1;
    appendAccent(entranceIndex, composition);
    const next = createComposition(lyrics, composition, entranceIndex);
    compositionLayer.appendChild(next);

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
          settings.reducedMotion || reduceMotionQuery.matches ? 0 : settings.durationMs + 120,
        ),
      );
    }
    currentComposition = next;
    if (!currentText.trim()) next.dataset.layout = "sparse";
  }

  applySettings();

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
        const composition = COMPOSITIONS.find((item) => item === layout) ?? "sparse";
        appendAccent(sequence, composition);
      }
    },
    dispose(): void {
      clearPendingExits();
      currentComposition = null;
      lastLyrics = null;
      layer.remove();
    },
  };
}
