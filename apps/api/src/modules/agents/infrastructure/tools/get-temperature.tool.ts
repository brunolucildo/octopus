import { z } from 'zod';
import { ToolExecutionError } from '../../domain/errors.js';
import type { AgentTool } from '../../application/ports/agent-tool.js';

const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const REQUEST_TIMEOUT_MS = 10_000;

const inputSchema = z.strictObject({
  latitude: z
    .number({ error: 'Latitude deve ser um número.' })
    .min(-90, 'Latitude deve estar entre -90 e 90.')
    .max(90, 'Latitude deve estar entre -90 e 90.'),
  longitude: z
    .number({ error: 'Longitude deve ser um número.' })
    .min(-180, 'Longitude deve estar entre -180 e 180.')
    .max(180, 'Longitude deve estar entre -180 e 180.'),
});

export type GetTemperatureInput = z.infer<typeof inputSchema>;

export type GetTemperatureOutput = {
  latitude: number;
  longitude: number;
  temperature: number;
  unit: string;
  /** Horário da medição em UTC (`aaaa-mm-ddThh:mm`), como devolvido pelo Open-Meteo. */
  time: string;
};

const forecastSchema = z.object({
  current_units: z.object({ temperature_2m: z.string() }),
  current: z.object({ time: z.string(), temperature_2m: z.number() }),
});

/** Temperatura atual (a 2 m do solo) de uma coordenada, via Open-Meteo (API pública, sem chave). */
export class GetTemperatureTool implements AgentTool<GetTemperatureInput> {
  readonly id = 'get_temperature';
  readonly description =
    'Busca a temperatura atual em graus Celsius de um local a partir da latitude e da longitude. ' +
    'Exemplo: São Paulo fica em latitude -23.5505 e longitude -46.6333.';
  readonly inputSchema = inputSchema;

  constructor(private readonly fetchFn: typeof fetch = fetch) {}

  async execute({ latitude, longitude }: GetTemperatureInput, { signal }: { signal: AbortSignal }): Promise<GetTemperatureOutput> {
    const url = new URL(FORECAST_URL);
    url.searchParams.set('latitude', String(latitude));
    url.searchParams.set('longitude', String(longitude));
    url.searchParams.set('current', 'temperature_2m');

    let response: Response;
    try {
      response = await this.fetchFn(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]) });
    } catch {
      throw new ToolExecutionError('Não foi possível consultar o serviço de clima (Open-Meteo).');
    }
    if (!response.ok) {
      throw new ToolExecutionError(`O serviço de clima (Open-Meteo) respondeu com erro ${response.status}.`);
    }

    const parsed = forecastSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) {
      throw new ToolExecutionError('O serviço de clima (Open-Meteo) devolveu uma resposta inesperada.');
    }

    return {
      latitude,
      longitude,
      temperature: parsed.data.current.temperature_2m,
      unit: parsed.data.current_units.temperature_2m,
      time: parsed.data.current.time,
    };
  }
}
