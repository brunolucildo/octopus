import { act, fireEvent, render, screen } from "@testing-library/react";
import { Profiler } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emitMascotEvent } from "../events";
import { setMascotVisible } from "../preference";
import { Mascot } from "./mascot";
import { MascotToggle } from "./mascot-toggle";

const originalMatchMedia = window.matchMedia;

function mockMedia({ reducedMotion = false, noMouse = false } = {}) {
  window.matchMedia = ((query: string) => ({
    matches: query.includes("prefers-reduced-motion") ? reducedMotion : noMouse,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

function movePointer(x: number, y: number) {
  fireEvent(window, new MouseEvent("pointermove", { clientX: x, clientY: y }));
}

function getMascot(): HTMLElement {
  const element = document.querySelector<HTMLElement>("[data-mascot]");
  if (element === null) throw new Error("mascote não renderizado");
  return element;
}

describe("Mascot", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Com 0,5 o porquinho nasce no meio da janela, virado para a direita.
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    window.localStorage.clear();
    mockMedia();
    act(() => setMascotVisible(true));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    window.matchMedia = originalMatchMedia;
  });

  it("é decorativo: aria-hidden, sem foco e sem elementos interativos", () => {
    render(<Mascot />);
    const mascot = getMascot();
    expect(mascot).toHaveAttribute("aria-hidden", "true");
    expect(mascot.querySelectorAll("a, button, input, [tabindex]")).toHaveLength(0);
    expect(mascot.querySelector("svg")).not.toBeNull();
  });

  it("anda: a posição horizontal muda com o tempo e fica dentro da janela", () => {
    render(<Mascot />);
    const mascot = getMascot();
    const xs = new Set<string>();
    for (let i = 0; i < 40; i += 1) {
      act(() => {
        vi.advanceTimersByTime(500);
      });
      xs.add(mascot.style.transform);
    }
    expect(xs.size).toBeGreaterThan(3);
    for (const transform of xs) {
      const x = Number(/translate3d\((-?[\d.]+)px/.exec(transform)?.[1]);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(window.innerWidth);
    }
  });

  it("as pupilas seguem o cursor", () => {
    render(<Mascot />);
    const mascot = getMascot();
    movePointer(window.innerWidth - 4, 700);
    expect(Number(mascot.style.getPropertyValue("--pupil-x"))).toBeGreaterThan(0);
    movePointer(4, 20);
    expect(Number(mascot.style.getPropertyValue("--pupil-x"))).toBeLessThan(0);
    expect(Number(mascot.style.getPropertyValue("--pupil-y"))).toBeLessThan(0);
    fireEvent.mouseLeave(document.documentElement);
    expect(Number(mascot.style.getPropertyValue("--pupil-x"))).toBe(0);
  });

  it("persegue o cursor depois de 10 s com o ponteiro parado", () => {
    render(<Mascot />);
    const mascot = getMascot();
    movePointer(100, 700);
    act(() => {
      vi.advanceTimersByTime(9_500);
    });
    expect(mascot.dataset.state).not.toBe("chasing");
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(mascot.dataset.state).toBe("chasing");
  });

  it("reage a um evento do app", () => {
    render(<Mascot />);
    act(() => emitMascotEvent("run-completed"));
    expect(getMascot().dataset.reaction).toBe("happy");
    act(() => {
      vi.advanceTimersByTime(2_500);
    });
    expect(getMascot().dataset.reaction).toBeUndefined();
  });

  it("com movimento reduzido fica parado, sem perseguir, mas troca de expressão", () => {
    mockMedia({ reducedMotion: true });
    render(<Mascot />);
    const mascot = getMascot();
    act(() => {
      vi.advanceTimersByTime(500);
    });
    const parked = mascot.style.transform;
    movePointer(100, 700);
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(mascot.style.transform).toBe(parked);
    expect(mascot.dataset.state).toBe("resting");
    act(() => emitMascotEvent("run-failed"));
    expect(mascot.dataset.reaction).toBe("sad");
    expect(mascot.style.transform).toBe(parked);
  });

  it("sem mouse (toque) anda e reage, mas não olha o cursor nem persegue", () => {
    mockMedia({ noMouse: true });
    render(<Mascot />);
    const mascot = getMascot();
    movePointer(100, 700);
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(["walking", "pausing"]).toContain(mascot.dataset.state);
    expect(Number(mascot.style.getPropertyValue("--pupil-x"))).toBe(0);
    act(() => emitMascotEvent("agent-created"));
    expect(mascot.dataset.reaction).toBe("happy");
  });

  it("não re-renderiza por quadro de animação", () => {
    const onRender = vi.fn();
    render(
      <Profiler id="mascot" onRender={onRender}>
        <Mascot />
      </Profiler>,
    );
    const afterMount = onRender.mock.calls.length;
    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(onRender.mock.calls.length).toBe(afterMount);
  });

  it("não deixa laço nem listener ao desmontar", () => {
    const { unmount } = render(<Mascot />);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    expect(() => {
      movePointer(10, 10);
      emitMascotEvent("run-completed");
    }).not.toThrow();
  });
});

describe("MascotToggle", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
    mockMedia();
    act(() => setMascotVisible(true));
  });

  afterEach(() => {
    vi.useRealTimers();
    window.matchMedia = originalMatchMedia;
  });

  it("esconde e mostra a Palmeirinha, sem aria-pressed", () => {
    render(
      <>
        <MascotToggle />
        <Mascot />
      </>,
    );
    const button = screen.getByRole("button", { name: "Esconder a Palmeirinha" });
    expect(button).not.toHaveAttribute("aria-pressed");
    expect(document.querySelector("[data-mascot]")).not.toBeNull();

    fireEvent.click(button);
    expect(document.querySelector("[data-mascot]")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    const show = screen.getByRole("button", { name: "Mostrar a Palmeirinha" });
    expect(show).not.toHaveAttribute("aria-pressed");

    fireEvent.click(show);
    expect(document.querySelector("[data-mascot]")).not.toBeNull();
  });

  it("guarda a preferência no localStorage", () => {
    render(<MascotToggle />);
    fireEvent.click(screen.getByRole("button", { name: "Esconder a Palmeirinha" }));
    expect(window.localStorage.getItem("multi-agents:mascot")).toBe("hidden");
  });
});
