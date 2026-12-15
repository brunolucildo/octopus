import { renderHook, act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// O estado da sessão vive no módulo; cada teste carrega uma cópia limpa, como um recarregamento.
async function loadModule() {
  vi.resetModules();
  return import("./preference");
}

describe("preferência de mostrar o mascote", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("começa visível", async () => {
    const { useMascotVisible } = await loadModule();
    const { result } = renderHook(() => useMascotVisible());
    expect(result.current).toBe(true);
  });

  it("esconde, atualiza quem está ouvindo e persiste após recarregar", async () => {
    const first = await loadModule();
    const { result } = renderHook(() => first.useMascotVisible());
    act(() => first.setMascotVisible(false));
    expect(result.current).toBe(false);
    expect(window.localStorage.getItem(first.MASCOT_STORAGE_KEY)).toBe("hidden");

    const reloaded = await loadModule();
    const { result: afterReload } = renderHook(() => reloaded.useMascotVisible());
    expect(afterReload.current).toBe(false);
  });

  it("volta a mostrar", async () => {
    const mod = await loadModule();
    const { result } = renderHook(() => mod.useMascotVisible());
    act(() => mod.setMascotVisible(false));
    act(() => mod.setMascotVisible(true));
    expect(result.current).toBe(true);
  });

  it("funciona na sessão quando o localStorage lança erro", async () => {
    const mod = await loadModule();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("cota");
    });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("bloqueado");
    });
    const { result } = renderHook(() => mod.useMascotVisible());
    expect(result.current).toBe(true);
    expect(() => act(() => mod.setMascotVisible(false))).not.toThrow();
    expect(result.current).toBe(false);
  });
});
