import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isForbiddenAddress, validateFetchUrl } from '../domain/ip-guard.js';
import {
  PAI_FETCH_MAX_BYTES,
  PAI_FETCH_MAX_REDIRECTS,
  PAI_FETCH_RESULT_MAX_CHARS,
  PAI_FETCH_TIMEOUT_MS,
} from '../domain/limits.js';

export type Resolved = { address: string; family: 4 | 6 };
export type TransportResponse = { status: number; headers: Readonly<Record<string, string | undefined>>; body: Uint8Array };
export type Transport = (url: URL, pinned: Resolved, signal: AbortSignal) => Promise<TransportResponse>;
export type Resolver = (hostname: string) => Promise<Resolved[]>;

export type FetchOutcome =
  | { ok: true; url: string; contentType: string; text: string; truncated: boolean }
  | { ok: false; reason: string };

const ALLOWED_TYPES = /^(text\/[\w.+-]+|application\/(json|xhtml\+xml|xml)|application\/[\w.+-]+\+(json|xml))$/i;

const defaultResolver: Resolver = async (hostname) => {
  const records = await dnsLookup(hostname, { all: true, verbatim: true });
  return records.map((record) => ({ address: record.address, family: record.family === 6 ? 6 : 4 }));
};

/**
 * Conexão ao IP já validado (sem nova resolução, contra DNS rebinding) e corpo limitado em bytes. O `Host` e o
 * SNI continuam sendo o nome original.
 */
const defaultTransport: Transport = (url, pinned, signal) =>
  new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    const request = client.request(
      url,
      {
        method: 'GET',
        signal,
        headers: { accept: 'text/html,text/plain,application/json;q=0.9,*/*;q=0.1', 'user-agent': 'octopus-personal-ai/1.0' },
        lookup: (_hostname, _options, callback) => {
          // `all` é pedido pelo Node recente; devolve nos dois formatos aceitos.
          (callback as unknown as (error: null, address: string, family: number) => void)(null, pinned.address, pinned.family);
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > PAI_FETCH_MAX_BYTES) {
            response.destroy();
            reject(new Error('Resposta acima de 1 MiB.'));
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () => {
          const headers: Record<string, string | undefined> = {};
          for (const [name, value] of Object.entries(response.headers)) {
            headers[name] = Array.isArray(value) ? value[0] : value;
          }
          resolve({ status: response.statusCode ?? 0, headers, body: Buffer.concat(chunks) });
        });
        response.on('error', reject);
      },
    );
    request.on('error', reject);
    request.end();
  });

/** HTML → texto: remove script/style/tags, decodifica o básico e comprime espaços. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|noscript|template|svg)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|br|section|article)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * `fetch` seguro do agente (spec 0022, R12): só http(s), DNS resolvido e validado em cada salto (inclusive
 * redirects, máx. 3), conexão ao IP validado, timeout, corpo ≤ 1 MiB, só tipos de texto.
 */
export class SafeFetcher {
  constructor(
    private readonly resolver: Resolver = defaultResolver,
    private readonly transport: Transport = defaultTransport,
    private readonly timeoutMs: number = PAI_FETCH_TIMEOUT_MS,
  ) {}

  async fetch(rawUrl: string, signal?: AbortSignal): Promise<FetchOutcome> {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let current = validateFetchUrl(rawUrl);
    for (let hop = 0; hop <= PAI_FETCH_MAX_REDIRECTS; hop += 1) {
      if (typeof current === 'string') return { ok: false, reason: current };
      const url: URL = current;

      let pinned: Resolved | null;
      try {
        pinned = await this.pick(url.hostname);
      } catch {
        return { ok: false, reason: 'Não foi possível resolver o endereço.' };
      }
      if (pinned === null) return { ok: false, reason: 'Destino bloqueado: endereço interno ou reservado.' };

      let response: TransportResponse;
      try {
        response = await this.transport(url, pinned, combined);
      } catch {
        return { ok: false, reason: 'Falha ao buscar a página (erro de rede, tempo esgotado ou resposta grande demais).' };
      }

      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.location;
        if (!location) return { ok: false, reason: 'Redirecionamento sem destino.' };
        current = validateFetchUrl(new URL(location, url).toString());
        continue;
      }
      if (response.status < 200 || response.status >= 300) {
        return { ok: false, reason: `A página respondeu com status ${response.status}.` };
      }
      const contentType = (response.headers['content-type'] ?? 'text/plain').split(';')[0]?.trim() ?? 'text/plain';
      if (!ALLOWED_TYPES.test(contentType)) return { ok: false, reason: `Tipo de conteúdo não suportado: ${contentType}.` };

      const raw = new TextDecoder('utf-8', { fatal: false }).decode(response.body);
      const text = /html/i.test(contentType) ? htmlToText(raw) : raw.trim();
      const truncated = text.length > PAI_FETCH_RESULT_MAX_CHARS;
      return { ok: true, url: url.toString(), contentType, text: text.slice(0, PAI_FETCH_RESULT_MAX_CHARS), truncated };
    }
    return { ok: false, reason: 'Redirecionamentos demais.' };
  }

  /** O primeiro endereço, se TODOS os resolvidos forem públicos (um interno no meio já reprova). */
  private async pick(hostname: string): Promise<Resolved | null> {
    const host = hostname.replace(/^\[|\]$/g, '');
    const records = await this.resolver(host);
    if (records.length === 0 || records.some((record) => isForbiddenAddress(record.address))) return null;
    return records[0] ?? null;
  }
}
