import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Lido do disco: com `css: false` o Vitest não entrega o CSS por import.
const css = readFileSync(path.resolve(import.meta.dirname, "index.css"), "utf8");

/** Lê os tokens `--nome: #hex;` do bloco `:root` de `index.css`. */
function readTokens(source: string): Map<string, string> {
  const root = /:root\s*\{([\s\S]*?)\n\}/.exec(source)?.[1] ?? "";
  const tokens = new Map<string, string>();
  for (const [, name, value] of root.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    if (name !== undefined && value !== undefined) tokens.set(name, value.toLowerCase());
  }
  return tokens;
}

const tokens = readTokens(css);

function token(name: string): string {
  const value = tokens.get(name);
  if (value === undefined) throw new Error(`Token --${name} ausente em index.css`);
  return value;
}

function channels(hex: string): { r: number; g: number; b: number } {
  const at = (i: number) => Number.parseInt(hex.slice(i, i + 2), 16) / 255;
  return { r: at(1), g: at(3), b: at(5) };
}

function luminance(hex: string): number {
  const linear = (v: number) => (v <= 0.039_28 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const { r, g, b } = channels(hex);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** Razão de contraste WCAG 2.x. */
function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function hue(hex: string): number {
  const { r, g, b } = channels(hex);
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  if (delta === 0) return 0;
  const h =
    max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return (h * 60 + 360) % 360;
}

/** Paleta "Fundo do mar" (spec 0020, §2). */
const PALETTE: Record<string, string> = {
  background: "#0a0d16",
  card: "#111522",
  popover: "#111522",
  secondary: "#181d2d",
  muted: "#181d2d",
  accent: "#20263a",
  border: "#272e44",
  input: "#5d6687",
  foreground: "#e8eaf4",
  "muted-foreground": "#959cb8",
  primary: "#9b8cff",
  ring: "#9b8cff",
  "primary-foreground": "#140c38",
  destructive: "#f2706a",
  "destructive-foreground": "#2a0a08",
  warning: "#f0b54a",
  "warning-foreground": "#2b1d04",
  success: "#4fd18b",
  "success-foreground": "#062413",
};

const TEXT_PAIRS: Array<[string, string]> = [
  ["foreground", "background"],
  ["foreground", "card"],
  ["muted-foreground", "background"],
  ["muted-foreground", "card"],
  ["primary-foreground", "primary"],
  ["destructive-foreground", "destructive"],
  ["warning-foreground", "warning"],
  ["success-foreground", "success"],
  ["secondary-foreground", "secondary"],
  ["accent-foreground", "accent"],
];

const UI_PAIRS: Array<[string, string]> = [
  ["primary", "background"],
  ["primary", "card"],
  ["ring", "background"],
  ["ring", "card"],
  ["input", "background"],
  ["input", "card"],
];

describe("tema (spec 0020)", () => {
  it.each(Object.entries(PALETTE))("--%s vale %s", (name, value) => {
    expect(token(name)).toBe(value);
  });

  it.each(TEXT_PAIRS)("texto %s sobre %s tem contraste ≥ 4,5:1", (fg, bg) => {
    expect(contrast(token(fg), token(bg)), `${fg}/${bg}`).toBeGreaterThanOrEqual(4.5);
  });

  it.each(UI_PAIRS)("componente %s contra %s tem contraste ≥ 3:1", (fg, bg) => {
    expect(contrast(token(fg), token(bg)), `${fg}/${bg}`).toBeGreaterThanOrEqual(3);
  });

  it("separa o matiz de primary e destructive em pelo menos 60°", () => {
    const diff = Math.abs(hue(token("primary")) - hue(token("destructive")));
    expect(Math.min(diff, 360 - diff)).toBeGreaterThanOrEqual(60);
  });
});
