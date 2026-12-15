import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// O jsdom não implementa estas APIs, que o Radix UI usa em sheets, dialogs e radio groups.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub;

function polyfillElementMethod(name: string, value: () => unknown) {
  if (name in Element.prototype) return;
  Object.defineProperty(Element.prototype, name, { value, configurable: true, writable: true });
}

// Sem `pointer: coarse` nos testes: simula um desktop com mouse.
window.matchMedia ??= (query: string) =>
  ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }) satisfies MediaQueryList;

polyfillElementMethod("scrollIntoView", () => undefined);
polyfillElementMethod("hasPointerCapture", () => false);
polyfillElementMethod("releasePointerCapture", () => undefined);
polyfillElementMethod("setPointerCapture", () => undefined);

afterEach(() => {
  cleanup();
});
