// Tiny DOM helpers for the UI components.
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', parent?: HTMLElement | null, html = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  if (parent) parent.appendChild(e);
  return e;
}

/** A button that never keeps keyboard focus (Space / Enter stay game keys) and never leaks touches to the world. */
export function button(cls: string, parent: HTMLElement | null, html: string, onClick: (e: MouseEvent) => void): HTMLButtonElement {
  const b = el('button', cls, parent, html);
  b.type = 'button';
  b.tabIndex = -1;
  b.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    e.preventDefault(); // no focus, no emulated mouse/ghost click delay
  });
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick(e);
  });
  return b;
}

/** Stop pointer events reaching the canvas (panels that are hit targets). */
export function shield(e: HTMLElement): void {
  e.addEventListener('pointerdown', (ev) => ev.stopPropagation());
}

/** Sets text only when it changed (avoids layout work every frame). */
export function setText(e: HTMLElement, t: string): void {
  if (e.textContent !== t) e.textContent = t;
}

export function setHTML(e: Element, h: string): void {
  const r = e as unknown as { __h?: string };
  if (r.__h !== h) {
    r.__h = h;
    e.innerHTML = h;
  }
}

export function toggle(e: Element, cls: string, on: boolean): void {
  if (e.classList.contains(cls) !== on) e.classList.toggle(cls, on);
}

export const isTouch = (): boolean =>
  typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window || new URLSearchParams(location.search).has('touch'));
