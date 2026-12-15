import type { ComponentProps } from "react";
import { Input } from "@/components/ui/input";
import {
  AGENT_TEMPERATURE_STEP,
  DEFAULT_AGENT_TEMPERATURE,
  MAX_AGENT_TEMPERATURE,
  MIN_AGENT_TEMPERATURE,
} from "../types";

type TemperatureFieldProps = {
  /** Texto do formulário (pode estar vazio ou inválido enquanto a pessoa digita). */
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  /** `id`, `name`, `aria-invalid` e `aria-describedby` vindos do `Field`: vão para o campo numérico. */
  inputProps: Pick<ComponentProps<"input">, "id" | "name" | "aria-invalid" | "aria-describedby">;
};

/** Valor para posicionar o termômetro: texto inválido ou fora da faixa não quebra o desenho. */
function sliderValue(raw: string): number {
  const parsed = Number(raw.trim().replace(",", "."));
  if (raw.trim() === "" || Number.isNaN(parsed)) return DEFAULT_AGENT_TEMPERATURE;
  return Math.min(MAX_AGENT_TEMPERATURE, Math.max(MIN_AGENT_TEMPERATURE, parsed));
}

/**
 * Termômetro horizontal: o tubo enche de azul-água (preciso) até laranja (criativo) conforme a
 * temperatura sobe. O campo numérico ao lado continua sendo a forma de digitar um valor exato.
 */
export function TemperatureField({ value, onChange, disabled, inputProps }: TemperatureFieldProps) {
  const current = sliderValue(value);
  const progress =
    (current - MIN_AGENT_TEMPERATURE) / (MAX_AGENT_TEMPERATURE - MIN_AGENT_TEMPERATURE);

  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <div
            className="thermo"
            data-disabled={disabled ? "" : undefined}
            style={{ "--thermo-progress": progress } as React.CSSProperties}
          >
            <span className="thermo-bulb" aria-hidden="true" />
            <span className="thermo-tube" aria-hidden="true">
              <span className="thermo-mercury" />
            </span>
            <input
              type="range"
              className="thermo-range"
              aria-label="Temperatura (controle deslizante)"
              min={MIN_AGENT_TEMPERATURE}
              max={MAX_AGENT_TEMPERATURE}
              step={AGENT_TEMPERATURE_STEP}
              value={current}
              disabled={disabled}
              onChange={(event) => onChange(Number(event.target.value).toFixed(1))}
            />
          </div>
          <div
            aria-hidden="true"
            className="mt-1.5 flex justify-between pl-7 text-xs text-muted-foreground"
          >
            <span>Preciso</span>
            <span>Criativo</span>
          </div>
        </div>
        <Input
          {...inputProps}
          type="number"
          inputMode="decimal"
          min={MIN_AGENT_TEMPERATURE}
          max={MAX_AGENT_TEMPERATURE}
          step={AGENT_TEMPERATURE_STEP}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          autoComplete="off"
          className="w-24 shrink-0 font-mono text-[0.8125rem] tabular-nums"
          disabled={disabled}
        />
      </div>
    </div>
  );
}
