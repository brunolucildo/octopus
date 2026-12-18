import { cn } from "@/lib/utils";

/*
 * Símbolo "Núcleo e braços" (spec 0020, opção A), grade 24 × 24: cúpula com o núcleo vazado
 * e cinco braços que terminam em nós (os agentes). Os mesmos traços geram os SVGs de
 * `public/brand/` e o favicon; ao mudar a geometria aqui, atualize-os também (`.docs/BRAND.md`).
 */
const HEAD =
  "M5 11.5A7 7 0 0 1 19 11.5V12.5Q19 13.5 18 13.5H6Q5 13.5 5 12.5ZM13.75 9.5A1.75 1.75 0 1 0 10.25 9.5A1.75 1.75 0 1 0 13.75 9.5Z";

const ARMS = [
  "M12 13.5V19",
  "M10 13.5Q9.6 17 7.2 18.6",
  "M14 13.5Q14.4 17 16.8 18.6",
  "M7.4 13Q4.6 13.6 3.6 16",
  "M16.6 13Q19.4 13.6 20.4 16",
] as const;

const NODES = [
  { cx: 12, cy: 20.6, r: 1.5 },
  { cx: 5.9, cy: 19.4, r: 1.5 },
  { cx: 18.1, cy: 19.4, r: 1.5 },
  { cx: 3.2, cy: 17.5, r: 1.4 },
  { cx: 20.8, cy: 17.5, r: 1.4 },
] as const;

export type OctopusSymbolProps = {
  /** `brand`: cabeça e braços em `primary`, nós em `foreground`. `mono`: tudo em `currentColor`. */
  tone?: "brand" | "mono";
  /** Nome acessível. Sem ele, o símbolo é decorativo (`aria-hidden`). */
  label?: string;
  className?: string;
};

export function OctopusSymbol({ tone = "brand", label, className }: OctopusSymbolProps) {
  const body = tone === "brand" ? "text-primary" : undefined;
  const nodes = tone === "brand" ? "text-foreground" : undefined;
  const a11y = label ? { role: "img", "aria-label": label } : { "aria-hidden": true as const };

  return (
    <svg
      viewBox="0 0 24 24"
      className={cn("shrink-0", className)}
      data-tone={tone}
      focusable="false"
      {...a11y}
    >
      <path d={HEAD} fillRule="evenodd" fill="currentColor" className={body} />
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        className={body}
      >
        {ARMS.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
      <g fill="currentColor" className={nodes}>
        {NODES.map((node) => (
          <circle key={`${node.cx}-${node.cy}`} {...node} />
        ))}
      </g>
    </svg>
  );
}
