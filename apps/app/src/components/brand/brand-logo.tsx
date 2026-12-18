import { OctopusSymbol } from "@/components/brand/octopus-symbol";
import { cn } from "@/lib/utils";

const SIZES = {
  // Símbolo ≈ altura das maiúsculas × 1,4 (o SVG tem respiro interno) e espaço ≈ metade da
  // parte desenhada do símbolo (spec 0020, §2). O `sm` cabe no cabeçalho em 375 px sem quebrar.
  sm: { symbol: "size-6", word: "text-base", gap: "gap-1.5" },
  md: { symbol: "size-8", word: "text-2xl", gap: "gap-4" },
} as const;

export type BrandLogoProps = {
  /** `lockup`: símbolo + palavra. `symbol`: só o símbolo, com nome acessível "Octopus". */
  variant?: "lockup" | "symbol";
  size?: keyof typeof SIZES;
  tone?: "brand" | "mono";
  className?: string;
};

/** Marca do Octopus: o único lugar do app que desenha o logo (spec 0020, R3). */
export function BrandLogo({
  variant = "lockup",
  size = "sm",
  tone = "brand",
  className,
}: BrandLogoProps) {
  const s = SIZES[size];

  if (variant === "symbol") {
    return <OctopusSymbol tone={tone} label="Octopus" className={cn(s.symbol, className)} />;
  }

  return (
    <span className={cn("inline-flex items-center", s.gap, className)}>
      <OctopusSymbol tone={tone} className={s.symbol} />
      <span translate="no" className={cn("font-display font-semibold tracking-[-0.01em]", s.word)}>
        Octopus
      </span>
    </span>
  );
}
