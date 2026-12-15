import { describe, expect, it, vi } from "vitest";
import { emitMascotEvent, subscribeMascotEvents } from "./events";

describe("eventos do mascote", () => {
  it("entrega o evento a quem está ouvindo", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeMascotEvents(listener);
    emitMascotEvent("run-completed");
    expect(listener).toHaveBeenCalledWith("run-completed");
    unsubscribe();
  });

  it("para de entregar depois de cancelar a inscrição", () => {
    const listener = vi.fn();
    subscribeMascotEvents(listener)();
    emitMascotEvent("agent-created");
    expect(listener).not.toHaveBeenCalled();
  });

  it("não falha quando ninguém está ouvindo", () => {
    expect(() => emitMascotEvent("agent-removed")).not.toThrow();
  });
});
