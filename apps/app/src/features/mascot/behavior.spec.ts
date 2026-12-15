import { describe, expect, it } from "vitest";
import {
  createMascotState,
  IDLE_CHASE_MS,
  pointerLeft,
  pointerMoved,
  pupilOffset,
  reactTo,
  tick,
  type MascotEnv,
  type MascotState,
} from "./behavior";

const SIZE = 30;
const FIGURE_HEIGHT = 44;

function makeEnv(overrides: Partial<MascotEnv> = {}): MascotEnv {
  return {
    width: 800,
    height: 600,
    size: SIZE,
    figureHeight: FIGURE_HEIGHT,
    reducedMotion: false,
    canChase: true,
    random: () => 0.5,
    ...overrides,
  };
}

/** Avança o relógio em passos de 100 ms, como o laço de animação faria. */
function run(state: MascotState, ms: number, env: MascotEnv = makeEnv()): MascotState {
  let current = state;
  let left = ms;
  while (left > 0) {
    const step = Math.min(100, left);
    current = tick(current, step, env);
    left -= step;
  }
  return current;
}

function start(env: MascotEnv = makeEnv()): MascotState {
  return createMascotState(env);
}

describe("andar (R2)", () => {
  it("anda, vira nas bordas, para e fica sempre dentro da janela", () => {
    const env = makeEnv({ width: 300 });
    let state = start(env);
    const seen = new Set<string>();
    const xs: number[] = [];
    const dirs = new Set<number>();
    for (let t = 0; t < 30_000; t += 100) {
      state = tick(state, 100, env);
      seen.add(state.mode);
      xs.push(state.x);
      dirs.add(state.dir);
    }
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...xs)).toBeLessThanOrEqual(300 - SIZE);
    expect(new Set(xs).size).toBeGreaterThan(5);
    expect(seen.has("walking")).toBe(true);
    expect(seen.has("pausing")).toBe(true);
    expect(dirs).toEqual(new Set([1, -1]));
  });

  it("limita a posição à nova largura quando a janela diminui (R12)", () => {
    let state = start(makeEnv({ width: 800 }));
    state = { ...state, x: 700 };
    state = tick(state, 16, makeEnv({ width: 400 }));
    expect(state.x).toBeLessThanOrEqual(400 - SIZE);
  });

  it("pisca de tempos em tempos", () => {
    const env = makeEnv();
    let state = start(env);
    let blinked = false;
    for (let t = 0; t < 8_000; t += 50) {
      state = tick(state, 50, env);
      if (state.clock < state.blinkUntil) blinked = true;
    }
    expect(blinked).toBe(true);
  });
});

describe("olhar o cursor (R3)", () => {
  it("olha para a frente sem posição conhecida", () => {
    const state = start();
    expect(pupilOffset(state, makeEnv())).toEqual({ x: 0, y: 0 });
  });

  it("desloca as pupilas na direção do cursor, limitadas ao olho", () => {
    const env = makeEnv();
    let state: MascotState = { ...start(env), x: 100, dir: 1 };
    state = pointerMoved(state, { x: 700, y: 560 });
    const right = pupilOffset(state, makeEnv());
    expect(right.x).toBeGreaterThan(0);
    expect(Math.hypot(right.x, right.y)).toBeLessThanOrEqual(2);

    state = pointerMoved(state, { x: 10, y: 100 });
    const upLeft = pupilOffset(state, makeEnv());
    expect(upLeft.x).toBeLessThan(0);
    expect(upLeft.y).toBeLessThan(0);
  });

  it("olha para o mesmo lado do cursor, qualquer que seja a direção em que anda", () => {
    const base: MascotState = { ...start(), x: 100 };
    const facingRight = pointerMoved({ ...base, dir: 1 }, { x: 700, y: 560 });
    const facingLeft = pointerMoved({ ...base, dir: -1 }, { x: 700, y: 560 });
    expect(pupilOffset(facingLeft, makeEnv()).x).toBeGreaterThan(0);
    expect(pupilOffset(facingRight, makeEnv()).x).toBeGreaterThan(0);
  });

  it("volta a olhar para a frente quando o ponteiro sai da janela", () => {
    let state = pointerMoved(start(), { x: 700, y: 560 });
    state = pointerLeft(state);
    expect(pupilOffset(state, makeEnv())).toEqual({ x: 0, y: 0 });
  });
});

describe("perseguir e pegar o cursor (R4, R5)", () => {
  const env = makeEnv();

  function withPointerAt(point: { x: number; y: number }): MascotState {
    return pointerMoved({ ...start(env), x: 50, dir: 1 }, point);
  }

  it("não persegue com o ponteiro parado por 9,9 s", () => {
    const state = run(withPointerAt({ x: 600, y: 580 }), IDLE_CHASE_MS - 100, env);
    expect(["walking", "pausing"]).toContain(state.mode);
  });

  it("persegue depois de 10,1 s, chega ao x do cursor e pula", () => {
    let state = run(withPointerAt({ x: 600, y: 580 }), IDLE_CHASE_MS + 100, env);
    expect(state.mode).toBe("chasing");
    state = run(state, 8_000, env);
    // depois da captura volta a andar/parar, com a reação de "peguei"
    expect(["walking", "pausing"]).toContain(state.mode);
  });

  it("alinha o centro ao cursor e salta durante a captura", () => {
    let state = run(withPointerAt({ x: 600, y: 580 }), IDLE_CHASE_MS + 100, env);
    let jumped = false;
    let capturedX = 0;
    for (let t = 0; t < 8_000; t += 50) {
      state = tick(state, 50, env);
      if (state.mode === "capturing") {
        jumped ||= state.jumpY > 0;
        capturedX = state.x;
      }
    }
    expect(jumped).toBe(true);
    expect(capturedX + SIZE / 2).toBeCloseTo(600, 0);
  });

  it("limita o alvo à janela quando o cursor está na borda", () => {
    let state = run(withPointerAt({ x: 799, y: 580 }), IDLE_CHASE_MS + 100, env);
    for (let t = 0; t < 15_000 && state.mode !== "capturing"; t += 50) state = tick(state, 50, env);
    expect(state.mode).toBe("capturing");
    expect(state.x).toBeLessThanOrEqual(800 - SIZE);
  });

  it("pula alto o bastante para se ver, mesmo com o cursor rente à borda inferior", () => {
    let state = run(withPointerAt({ x: 600, y: 595 }), IDLE_CHASE_MS + 100, env);
    let highest = 0;
    for (let t = 0; t < 15_000; t += 16) {
      state = tick(state, 16, env);
      highest = Math.max(highest, state.jumpY);
    }
    expect(highest).toBeGreaterThanOrEqual(40);
  });

  it("mostra a alegria de pegar se o cursor está ao alcance do pulo", () => {
    let state = run(withPointerAt({ x: 600, y: 590 }), IDLE_CHASE_MS + 100, env);
    for (let t = 0; t < 8_000 && state.reaction?.kind !== "caught"; t += 50) {
      state = tick(state, 50, env);
    }
    expect(state.reaction?.kind).toBe("caught");
  });

  it("mostra que não alcançou se o cursor está alto demais", () => {
    let state = run(withPointerAt({ x: 600, y: 40 }), IDLE_CHASE_MS + 100, env);
    for (let t = 0; t < 8_000 && state.reaction?.kind !== "missed"; t += 50) {
      state = tick(state, 50, env);
    }
    expect(state.reaction?.kind).toBe("missed");
  });

  it("recomeça a contagem se o ponteiro se mexer mais de 4 px", () => {
    let state = withPointerAt({ x: 600, y: 580 });
    state = run(state, 5_000, env);
    state = pointerMoved(state, { x: 620, y: 580 });
    state = run(state, 9_000, env);
    expect(["walking", "pausing"]).toContain(state.mode);
    state = run(state, 1_200, env);
    expect(state.mode).toBe("chasing");
  });

  it("ignora tremor de até 4 px na contagem", () => {
    let state = withPointerAt({ x: 600, y: 580 });
    state = run(state, 6_000, env);
    state = pointerMoved(state, { x: 603, y: 581 });
    state = run(state, 4_200, env);
    expect(state.mode).toBe("chasing");
  });

  it("nunca persegue sem ter visto o ponteiro", () => {
    const state = run(start(env), 60_000, env);
    expect(state.mode).not.toBe("chasing");
    expect(state.mode).not.toBe("capturing");
  });

  it("desiste e volta a andar se o ponteiro se mexer durante a perseguição", () => {
    let state = run(withPointerAt({ x: 700, y: 580 }), IDLE_CHASE_MS + 100, env);
    expect(state.mode).toBe("chasing");
    state = pointerMoved(state, { x: 720, y: 580 });
    expect(state.mode).toBe("giving-up");
    state = run(state, 1_500, env);
    expect(["walking", "pausing"]).toContain(state.mode);
  });

  it("desiste se o ponteiro sair da janela durante a perseguição", () => {
    let state = run(withPointerAt({ x: 700, y: 580 }), IDLE_CHASE_MS + 100, env);
    state = pointerLeft(state);
    state = run(state, 200, env);
    expect(["giving-up", "walking", "pausing"]).toContain(state.mode);
  });

  it("não persegue de novo enquanto o ponteiro não se mexer", () => {
    let state = run(withPointerAt({ x: 600, y: 580 }), IDLE_CHASE_MS + 100, env);
    state = run(state, 10_000, env); // captura termina
    state = run(state, 60_000, env);
    expect(state.mode).not.toBe("chasing");
    state = pointerMoved(state, { x: 300, y: 580 });
    state = run(state, IDLE_CHASE_MS + 200, env);
    expect(state.mode).toBe("chasing");
  });

  it("não persegue sem permissão (aba oculta, toque)", () => {
    const blocked = makeEnv({ canChase: false });
    const state = run(withPointerAt({ x: 600, y: 580 }), 30_000, blocked);
    expect(["walking", "pausing"]).toContain(state.mode);
  });
});

describe("reações aos eventos do app (R6)", () => {
  const env = makeEnv();

  it("reage de acordo com o evento", () => {
    const base = start(env);
    expect(reactTo(base, "run-completed").reaction?.kind).toBe("happy");
    expect(reactTo(base, "agent-created").reaction?.kind).toBe("happy");
    expect(reactTo(base, "run-failed").reaction?.kind).toBe("sad");
    expect(reactTo(base, "run-started").reaction?.kind).toBe("curious");
    expect(reactTo(base, "agent-removed").reaction?.kind).toBe("wave");
  });

  it("para de andar durante a reação (~2 s) e depois volta", () => {
    let state = reactTo({ ...start(env), mode: "walking", x: 100 }, "run-completed");
    const x = state.x;
    state = run(state, 1_000, env);
    expect(state.x).toBe(x);
    state = run(state, 1_500, env);
    expect(state.reaction).toBeNull();
    state = run(state, 1_000, env);
    expect(state.x).not.toBe(x);
  });

  it("descarta eventos a menos de 8 s da reação anterior", () => {
    let state = reactTo(start(env), "agent-created");
    state = run(state, 3_000, env);
    const again = reactTo(state, "agent-removed");
    expect(again.reaction).toBeNull();
    state = run(state, 5_500, env);
    expect(reactTo(state, "agent-removed").reaction?.kind).toBe("wave");
  });

  it("a alegria vem com pulinhos visíveis", () => {
    let state = reactTo({ ...start(env), mode: "pausing" }, "agent-created");
    let highest = 0;
    for (let t = 0; t < 2_000; t += 16) {
      state = tick(state, 16, env);
      highest = Math.max(highest, state.jumpY);
    }
    expect(highest).toBeGreaterThanOrEqual(15);
  });

  it("run-completed substitui a reação de início, mesmo dentro do intervalo", () => {
    let state = reactTo(start(env), "run-started");
    state = run(state, 500, env);
    state = reactTo(state, "run-completed");
    expect(state.reaction?.kind).toBe("happy");
  });

  it("run-failed ignora o intervalo de 8 s", () => {
    let state = reactTo(start(env), "agent-created");
    state = run(state, 3_000, env);
    expect(reactTo(state, "run-failed").reaction?.kind).toBe("sad");
  });

  it("não deixa um resultado substituir outro resultado em andamento", () => {
    const first = reactTo(start(env), "run-completed");
    expect(reactTo(first, "run-failed").reaction?.kind).toBe("happy");
  });

  it("não interrompe a perseguição nem a captura", () => {
    const chasing = { ...start(env), mode: "chasing" as const };
    expect(reactTo(chasing, "run-completed").reaction).toBeNull();
    const capturing = { ...start(env), mode: "capturing" as const };
    expect(reactTo(capturing, "run-failed").reaction).toBeNull();
  });

  it("a perseguição tem prioridade sobre uma reação em andamento", () => {
    let state = pointerMoved({ ...start(env), x: 50 }, { x: 600, y: 580 });
    state = run(state, IDLE_CHASE_MS - 200, env);
    state = reactTo(state, "agent-created");
    state = run(state, 500, env);
    expect(state.mode).toBe("chasing");
    expect(state.reaction).toBeNull();
  });
});

describe("movimento reduzido (R8)", () => {
  const reduced = makeEnv({ reducedMotion: true });

  it("fica parada no canto inferior direito", () => {
    const state = run(start(reduced), 20_000, reduced);
    expect(state.mode).toBe("resting");
    expect(state.x).toBeGreaterThan(800 - SIZE - 20);
    expect(state.x).toBeLessThanOrEqual(800 - SIZE);
    expect(state.jumpY).toBe(0);
  });

  it("não persegue nem pula, mas as pupilas continuam seguindo o cursor", () => {
    let state = pointerMoved(start(reduced), { x: 100, y: 580 });
    state = run(state, 40_000, reduced);
    expect(state.mode).toBe("resting");
    expect(state.jumpY).toBe(0);
    expect(pupilOffset(state, makeEnv()).x).toBeLessThan(0);
  });

  it("reage com troca de expressão, sem deslocamento", () => {
    let state = run(start(reduced), 500, reduced);
    const x = state.x;
    state = reactTo(state, "run-completed");
    expect(state.reaction?.kind).toBe("happy");
    state = run(state, 1_000, reduced);
    expect(state.x).toBe(x);
    expect(state.jumpY).toBe(0);
  });

  it("volta a andar quando a preferência é desligada em tempo de execução", () => {
    let state = run(start(reduced), 1_000, reduced);
    expect(state.mode).toBe("resting");
    state = run(state, 5_000, makeEnv());
    expect(["walking", "pausing"]).toContain(state.mode);
  });
});
