import { useLayoutEffect, useRef } from "react";
import {
  createMascotState,
  pointerLeft,
  pointerMoved,
  pupilOffset,
  reactTo,
  tick,
  type MascotEnv,
  type MascotState,
} from "../behavior";
import { subscribeMascotEvents } from "../events";
import { useMascotVisible } from "../preference";
import { PigArt } from "./pig-art";

const FALLBACK_SIZE_PX = 30;
const FALLBACK_FIGURE_HEIGHT_PX = 44;
/**
 * Teto do passo de animação: depois de um travamento o porquinho não "teleporta". É alto de
 * propósito: com `requestAnimationFrame` estrangulado (poucos quadros por segundo) os tempos da
 * spec (10 s de mouse parado, 2 s de reação) continuam valendo em tempo real.
 */
const MAX_FRAME_MS = 1_000;
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const NO_MOUSE_QUERY = "(hover: none), (pointer: coarse)";

function queryMedia(query: string): MediaQueryList | null {
  return typeof window.matchMedia === "function" ? window.matchMedia(query) : null;
}

function setAttribute(root: HTMLElement, name: string, value: string | null) {
  if (root.getAttribute(name) === value) return;
  if (value === null) root.removeAttribute(name);
  else root.setAttribute(name, value);
}

/** Palmeirinha: porquinho decorativo que anda na borda inferior da janela (spec 0006). */
export function Mascot() {
  const visible = useMascotVisible();
  return visible ? <MascotStage /> : null;
}

function MascotStage() {
  const rootRef = useRef<HTMLDivElement>(null);

  // Todo o movimento é imperativo (transform e atributos): o React não re-renderiza por quadro.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (root === null) return;

    // Sem `matchMedia` não dá para saber a preferência: ficar parado é o lado seguro.
    const reducedMotionQuery = queryMedia(REDUCED_MOTION_QUERY);
    const noMouseQuery = queryMedia(NO_MOUSE_QUERY);

    const readEnv = (): MascotEnv => ({
      width: document.documentElement.clientWidth || window.innerWidth,
      height: window.innerHeight,
      size: root.offsetWidth || FALLBACK_SIZE_PX,
      figureHeight: root.offsetHeight || FALLBACK_FIGURE_HEIGHT_PX,
      reducedMotion: reducedMotionQuery?.matches ?? true,
      canChase: !(noMouseQuery?.matches ?? false) && document.visibilityState !== "hidden",
      random: Math.random,
    });

    let state: MascotState = createMascotState(readEnv());

    const paint = (env: MascotEnv) => {
      const pupil = pupilOffset(state, env);
      root.style.transform = `translate3d(${state.x.toFixed(1)}px, ${(-state.jumpY).toFixed(1)}px, 0)`;
      root.style.setProperty("--mascot-dir", String(state.dir));
      root.style.setProperty("--pupil-x", pupil.x.toFixed(2));
      root.style.setProperty("--pupil-y", pupil.y.toFixed(2));
      setAttribute(root, "data-state", state.mode);
      setAttribute(root, "data-reaction", state.reaction?.kind ?? null);
      setAttribute(root, "data-blink", state.clock < state.blinkUntil ? "" : null);
    };

    let frame = 0;
    let lastTime: number | null = null;

    const loop = (time: number) => {
      frame = requestAnimationFrame(loop);
      const elapsed = lastTime === null ? 0 : Math.min(time - lastTime, MAX_FRAME_MS);
      lastTime = time;
      const env = readEnv();
      state = tick(state, elapsed, env);
      paint(env);
    };
    const start = () => {
      if (frame !== 0 || document.visibilityState === "hidden") return;
      lastTime = null;
      frame = requestAnimationFrame(loop);
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      frame = 0;
    };

    const onPointerMove = (event: PointerEvent) => {
      if (noMouseQuery?.matches === true || event.pointerType === "touch") return;
      state = pointerMoved(state, { x: event.clientX, y: event.clientY });
      paint(readEnv());
    };
    const onPointerLeave = () => {
      state = pointerLeft(state);
      paint(readEnv());
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") stop();
      else start();
    };
    const unsubscribe = subscribeMascotEvents((name) => {
      state = reactTo(state, name);
      paint(readEnv());
    });

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.documentElement.addEventListener("mouseleave", onPointerLeave);
    document.addEventListener("visibilitychange", onVisibilityChange);

    paint(readEnv());
    start();

    return () => {
      stop();
      unsubscribe();
      window.removeEventListener("pointermove", onPointerMove);
      document.documentElement.removeEventListener("mouseleave", onPointerLeave);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  return (
    <div ref={rootRef} className="mascot" aria-hidden="true" data-mascot="" data-state="walking">
      <PigArt />
    </div>
  );
}
