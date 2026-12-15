import { ToolExecutionError } from '../../domain/errors.js';
import { GetTemperatureTool } from './get-temperature.tool.js';

const SAO_PAULO = { latitude: -23.5505, longitude: -46.6333 };

const openMeteoBody = {
  latitude: -23.514938,
  longitude: -46.610504,
  current_units: { time: 'iso8601', interval: 'seconds', temperature_2m: '°C' },
  current: { time: '2026-12-09T22:30', interval: 900, temperature_2m: 21.5 },
};

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' }, ...init });
}

function setup(fetchFn: typeof fetch) {
  const fetchMock = vi.fn(fetchFn);
  return { tool: new GetTemperatureTool(fetchMock), fetchMock };
}

const context = () => ({ signal: new AbortController().signal });

describe('GetTemperatureTool', () => {
  it('expõe id, descrição e o schema de latitude/longitude', () => {
    const { tool } = setup(async () => jsonResponse(openMeteoBody));

    expect(tool.id).toBe('get_temperature');
    expect(tool.description).not.toBe('');
    expect(tool.inputSchema.safeParse(SAO_PAULO).success).toBe(true);
  });

  it('consulta o Open-Meteo com latitude, longitude e temperature_2m e devolve a temperatura atual', async () => {
    const { tool, fetchMock } = setup(async () => jsonResponse(openMeteoBody));

    const result = await tool.execute(SAO_PAULO, context());

    const calledWith = fetchMock.mock.calls[0]?.[0];
    expect(calledWith).toBeInstanceOf(URL);
    const url = calledWith as URL; // a tool sempre chama o fetch com uma URL (garantido acima)
    expect(url.origin + url.pathname).toBe('https://api.open-meteo.com/v1/forecast');
    expect(url.searchParams.get('latitude')).toBe('-23.5505');
    expect(url.searchParams.get('longitude')).toBe('-46.6333');
    expect(url.searchParams.get('current')).toBe('temperature_2m');
    expect(result).toEqual({ ...SAO_PAULO, temperature: 21.5, unit: '°C', time: '2026-12-09T22:30' });
  });

  it('repassa um signal que aborta quando o run é cancelado', async () => {
    const controller = new AbortController();
    const { tool, fetchMock } = setup(async () => jsonResponse(openMeteoBody));

    await tool.execute(SAO_PAULO, { signal: controller.signal });
    const signal = fetchMock.mock.calls[0]?.[1]?.signal;
    expect(signal?.aborted).toBe(false);

    controller.abort();
    expect(signal?.aborted).toBe(true);
  });

  it.each([
    ['latitude acima de 90', { latitude: 91, longitude: 0 }],
    ['latitude abaixo de -90', { latitude: -91, longitude: 0 }],
    ['longitude acima de 180', { latitude: 0, longitude: 181 }],
    ['longitude abaixo de -180', { latitude: 0, longitude: -181 }],
    ['latitude em texto', { latitude: '-23.5', longitude: 0 }],
    ['longitude ausente', { latitude: 0 }],
    ['campo desconhecido', { ...SAO_PAULO, cidade: 'São Paulo' }],
  ])('o schema recusa %s', (_caso, input) => {
    const { tool } = setup(async () => jsonResponse(openMeteoBody));

    expect(tool.inputSchema.safeParse(input).success).toBe(false);
  });

  it('falha com erro tipado quando o serviço responde com status de erro', async () => {
    const { tool } = setup(async () => new Response('x', { status: 503 }));

    await expect(tool.execute(SAO_PAULO, context())).rejects.toThrow(
      new ToolExecutionError('O serviço de clima (Open-Meteo) respondeu com erro 503.'),
    );
  });

  it('falha com erro tipado e sem vazar o erro original quando a rede falha', async () => {
    const { tool } = setup(async () => {
      throw new TypeError('fetch failed: connect ECONNREFUSED 10.0.0.1:443');
    });

    const error = await tool.execute(SAO_PAULO, context()).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ToolExecutionError);
    expect((error as Error).message).toBe('Não foi possível consultar o serviço de clima (Open-Meteo).');
  });

  it.each([
    ['sem o campo current', { current_units: { temperature_2m: '°C' } }],
    ['temperatura em texto', { ...openMeteoBody, current: { time: 'x', temperature_2m: '21.5' } }],
  ])('falha com erro tipado quando a resposta vem %s', async (_caso, body) => {
    const { tool } = setup(async () => jsonResponse(body));

    await expect(tool.execute(SAO_PAULO, context())).rejects.toThrow(ToolExecutionError);
  });

  it('falha com erro tipado quando o corpo não é JSON', async () => {
    const { tool } = setup(async () => new Response('<html>', { status: 200 }));

    await expect(tool.execute(SAO_PAULO, context())).rejects.toThrow(ToolExecutionError);
  });
});
