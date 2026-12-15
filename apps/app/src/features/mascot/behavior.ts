import type { MascotEventName } from "./events";

/**
 * Comportamento da Palmeirinha (spec 0006) como funções puras: o estado entra, o próximo estado
 * sai. Relógio, tamanho da janela, aleatoriedade e preferências vêm de `MascotEnv`, o que torna
 * tudo testável sem DOM nem `requestAnimationFrame`.
 */

/** Ponteiro parado por mais que isso dispara a perseguição (R4). */
export const IDLE_CHASE_MS = 10_000;
/** Movimentos de até 4 px não reiniciam a contagem (tremor da mão). */
export const POINTER_TOLERANCE_PX = 4;
export const WALK_SPEED_PX_S = 24;
export const CHASE_SPEED_PX_S = 72;
export const JUMP_MAX_PX = 96;
const JUMP_MIN_PX = 44;
const CAPTURE_MS = 600;
const GIVE_UP_MS = 1_000;
const REACTION_MS = 2_000;
export const REACTION_COOLDOWN_MS = 8_000;
const BLINK_MS = 150;
const HOP_PX = 18;
/** Deslocamento máximo da pupila, em unidades do SVG. */
const PUPIL_MAX = 1.5;
/** Altura do centro da cabeça, em fração da altura da figura (a cabeça fica no topo). */
const HEAD_CENTER_RATIO = 0.74;
const PUPIL_FULL_DISTANCE_PX = 80;
const RESTING_MARGIN_PX = 8;

export type Mode = "walking" | "pausing" | "chasing" | "capturing" | "giving-up" | "resting";
export type ReactionKind = "curious" | "happy" | "sad" | "wave" | "caught" | "missed";

export interface Point {
  x: number;
  y: number;
}

export interface Reaction {
  kind: ReactionKind;
  source: MascotEventName | "capture";
  leftMs: number;
}

export interface MascotEnv {
  /** Largura e altura da janela, em px. */
  width: number;
  height: number;
  /** Largura e altura do mascote, em px. */
  size: number;
  figureHeight: number;
  reducedMotion: boolean;
  /** Falso com aba oculta ou sem mouse (R5, R11). */
  canChase: boolean;
  random: () => number;
}

export interface MascotState {
  mode: Mode;
  /** Borda esquerda do mascote, em px. */
  x: number;
  dir: 1 | -1;
  /** Altura do pulo acima da borda inferior, em px. */
  jumpY: number;
  clock: number;
  modeElapsed: number;
  modeDuration: number;
  nextBlinkAt: number;
  blinkUntil: number;
  pointer: Point | null;
  anchor: Point | null;
  idleSince: number | null;
  /** Só persegue de novo depois de o ponteiro se mexer (R5). */
  chaseArmed: boolean;
  captureReach: boolean;
  captureJump: number;
  reaction: Reaction | null;
  lastReactionAt: number | null;
}

const REACTION_BY_EVENT: Record<MascotEventName, ReactionKind> = {
  "run-started": "curious",
  "run-completed": "happy",
  "run-failed": "sad",
  "agent-created": "happy",
  "agent-removed": "wave",
};

const RESULT_EVENTS: ReadonlySet<string> = new Set(["run-completed", "run-failed"]);

function between(random: () => number, min: number, max: number): number {
  return min + random() * (max - min);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function maxX(env: MascotEnv): number {
  return Math.max(0, env.width - env.size);
}

function restingX(env: MascotEnv): number {
  return Math.max(0, maxX(env) - RESTING_MARGIN_PX);
}

export function createMascotState(env: MascotEnv): MascotState {
  return {
    mode: env.reducedMotion ? "resting" : "walking",
    x: env.reducedMotion ? restingX(env) : between(env.random, 0, maxX(env)),
    dir: env.random() < 0.5 ? -1 : 1,
    jumpY: 0,
    clock: 0,
    modeElapsed: 0,
    modeDuration: between(env.random, 2_000, 6_000),
    nextBlinkAt: between(env.random, 3_000, 6_000),
    blinkUntil: 0,
    pointer: null,
    anchor: null,
    idleSince: null,
    chaseArmed: false,
    captureReach: false,
    captureJump: 0,
    reaction: null,
    lastReactionAt: null,
  };
}

export function pointerMoved(state: MascotState, point: Point): MascotState {
  const moved =
    state.anchor === null ||
    Math.hypot(point.x - state.anchor.x, point.y - state.anchor.y) > POINTER_TOLERANCE_PX;
  const next: MascotState = { ...state, pointer: point };
  if (!moved) return next;
  const restarted: MascotState = {
    ...next,
    anchor: point,
    idleSince: state.clock,
    chaseArmed: true,
  };
  return state.mode === "chasing" ? giveUp(restarted) : restarted;
}

export function pointerLeft(state: MascotState): MascotState {
  const next: MascotState = { ...state, pointer: null, anchor: null, idleSince: null };
  return state.mode === "chasing" ? giveUp(next) : next;
}

export function reactTo(state: MascotState, name: MascotEventName): MascotState {
  if (state.mode === "chasing" || state.mode === "capturing") return state;
  if (RESULT_EVENTS.has(name)) {
    // O resultado do run tem prioridade sobre o intervalo, mas não sobre outro resultado.
    if (state.reaction !== null && RESULT_EVENTS.has(state.reaction.source)) return state;
  } else if (
    state.lastReactionAt !== null &&
    state.clock - state.lastReactionAt < REACTION_COOLDOWN_MS
  ) {
    return state;
  }
  return {
    ...state,
    lastReactionAt: state.clock,
    reaction: { kind: REACTION_BY_EVENT[name], source: name, leftMs: REACTION_MS },
  };
}

export function tick(previous: MascotState, dtMs: number, env: MascotEnv): MascotState {
  let state: MascotState = { ...previous, clock: previous.clock + dtMs };
  state = tickBlink(state, env);
  state = tickReaction(state, dtMs);

  if (env.reducedMotion) {
    return { ...state, mode: "resting", x: restingX(env), jumpY: 0 };
  }
  if (state.mode === "resting") state = startWalking(state, env);
  state = { ...state, x: clamp(state.x, 0, maxX(env)) };
  state = maybeStartChase(state, env);

  switch (state.mode) {
    case "walking":
      return tickWalking(state, dtMs, env);
    case "pausing":
      return tickPausing(state, dtMs, env);
    case "chasing":
      return tickChasing(state, dtMs, env);
    case "capturing":
      return tickCapturing(state, dtMs, env);
    case "giving-up":
      return tickGivingUp(state, dtMs, env);
    case "resting":
      return state;
  }
}

/** Quanto a pupila se desloca (unidades do SVG) para olhar o cursor. */
export function pupilOffset(
  state: MascotState,
  env: Pick<MascotEnv, "size" | "height" | "figureHeight">,
): Point {
  if (state.pointer === null) return { x: 0, y: 0 };
  if (state.reaction?.kind === "curious") return { x: 0, y: -PUPIL_MAX };
  const centerX = state.x + env.size / 2;
  const centerY = env.height - state.jumpY - env.figureHeight * HEAD_CENTER_RATIO;
  const dx = state.pointer.x - centerX;
  const dy = state.pointer.y - centerY;
  const distance = Math.hypot(dx, dy);
  if (distance < 1) return { x: 0, y: 0 };
  const strength = Math.min(1, distance / PUPIL_FULL_DISTANCE_PX) * PUPIL_MAX;
  return { x: (dx / distance) * strength, y: (dy / distance) * strength };
}

function tickBlink(state: MascotState, env: MascotEnv): MascotState {
  if (state.clock < state.nextBlinkAt) return state;
  return {
    ...state,
    blinkUntil: state.clock + BLINK_MS,
    nextBlinkAt: state.clock + between(env.random, 3_000, 6_000),
  };
}

function tickReaction(state: MascotState, dtMs: number): MascotState {
  if (state.reaction === null) return state;
  const leftMs = state.reaction.leftMs - dtMs;
  return { ...state, reaction: leftMs > 0 ? { ...state.reaction, leftMs } : null };
}

function startWalking(state: MascotState, env: MascotEnv): MascotState {
  return {
    ...state,
    mode: "walking",
    modeElapsed: 0,
    modeDuration: between(env.random, 2_000, 6_000),
    jumpY: 0,
  };
}

function giveUp(state: MascotState): MascotState {
  return { ...state, mode: "giving-up", modeElapsed: 0, modeDuration: GIVE_UP_MS, jumpY: 0 };
}

function maybeStartChase(state: MascotState, env: MascotEnv): MascotState {
  const canStart =
    env.canChase &&
    state.pointer !== null &&
    state.chaseArmed &&
    state.idleSince !== null &&
    state.clock - state.idleSince > IDLE_CHASE_MS &&
    (state.mode === "walking" || state.mode === "pausing");
  if (!canStart) return state;
  return { ...state, mode: "chasing", modeElapsed: 0, chaseArmed: false, reaction: null, jumpY: 0 };
}

/** Durante uma reação o mascote para; a alegria ganha pulinhos. */
function reactionHop(state: MascotState): number {
  if (state.reaction?.kind !== "happy") return 0;
  const progress = 1 - state.reaction.leftMs / REACTION_MS;
  return HOP_PX * Math.abs(Math.sin(progress * Math.PI * 2));
}

function tickWalking(state: MascotState, dtMs: number, env: MascotEnv): MascotState {
  if (state.reaction !== null) return { ...state, jumpY: reactionHop(state) };
  let { x, dir } = state;
  x += (dir * WALK_SPEED_PX_S * dtMs) / 1_000;
  if (x <= 0) {
    x = 0;
    dir = 1;
  } else if (x >= maxX(env)) {
    x = maxX(env);
    dir = -1;
  }
  const modeElapsed = state.modeElapsed + dtMs;
  if (modeElapsed < state.modeDuration) return { ...state, x, dir, modeElapsed, jumpY: 0 };
  return {
    ...state,
    x,
    dir,
    mode: "pausing",
    modeElapsed: 0,
    modeDuration: between(env.random, 1_000, 3_000),
    jumpY: 0,
  };
}

function tickPausing(state: MascotState, dtMs: number, env: MascotEnv): MascotState {
  if (state.reaction !== null) return { ...state, jumpY: reactionHop(state) };
  const modeElapsed = state.modeElapsed + dtMs;
  if (modeElapsed < state.modeDuration) return { ...state, modeElapsed, jumpY: 0 };
  return {
    ...startWalking(state, env),
    dir: env.random() < 0.5 ? state.dir : state.dir === 1 ? -1 : 1,
  };
}

function tickChasing(state: MascotState, dtMs: number, env: MascotEnv): MascotState {
  if (state.pointer === null) return giveUp(state);
  const target = clamp(state.pointer.x - env.size / 2, 0, maxX(env));
  const delta = target - state.x;
  const step = (CHASE_SPEED_PX_S * dtMs) / 1_000;
  if (Math.abs(delta) > step) {
    return { ...state, x: state.x + Math.sign(delta) * step, dir: delta > 0 ? 1 : -1 };
  }
  const distanceFromBottom = env.height - state.pointer.y;
  return {
    ...state,
    x: target,
    dir: state.pointer.x >= target + env.size / 2 ? 1 : -1,
    mode: "capturing",
    modeElapsed: 0,
    modeDuration: CAPTURE_MS,
    captureReach: distanceFromBottom <= env.figureHeight + JUMP_MAX_PX,
    captureJump: clamp(distanceFromBottom - env.figureHeight / 2, JUMP_MIN_PX, JUMP_MAX_PX),
  };
}

function tickCapturing(state: MascotState, dtMs: number, env: MascotEnv): MascotState {
  const modeElapsed = state.modeElapsed + dtMs;
  if (modeElapsed < state.modeDuration) {
    const progress = modeElapsed / state.modeDuration;
    return { ...state, modeElapsed, jumpY: state.captureJump * Math.sin(Math.PI * progress) };
  }
  return {
    ...state,
    mode: "pausing",
    modeElapsed: 0,
    modeDuration: between(env.random, 1_000, 3_000),
    jumpY: 0,
    reaction: {
      kind: state.captureReach ? "caught" : "missed",
      source: "capture",
      leftMs: REACTION_MS,
    },
  };
}

function tickGivingUp(state: MascotState, dtMs: number, env: MascotEnv): MascotState {
  const modeElapsed = state.modeElapsed + dtMs;
  if (modeElapsed < state.modeDuration) return { ...state, modeElapsed, jumpY: 0 };
  return startWalking(state, env);
}
