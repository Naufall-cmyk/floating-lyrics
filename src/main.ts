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
