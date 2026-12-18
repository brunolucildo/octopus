import { isIP } from 'node:net';

/** Converte IPv4 "a.b.c.d" em número de 32 bits; `null` se malformado. */
function ipv4ToInt(address: string): number | null {
  const parts = address.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }
  return value;
}

const V4_BLOCKS: readonly (readonly [string, number])[] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

function inBlock(value: number, base: string, bits: number): boolean {
  const baseValue = ipv4ToInt(base) ?? 0;
  const size = 2 ** (32 - bits);
  return Math.floor(value / size) === Math.floor(baseValue / size);
}

/** Expande IPv6 para 8 grupos de 16 bits; `null` se malformado. Aceita sufixo IPv4 (`::ffff:1.2.3.4`). */
function ipv6Groups(address: string): number[] | null {
  let text = address.split('%')[0] ?? address;
  const lastColon = text.lastIndexOf(':');
  const tail = text.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = ipv4ToInt(tail);
    if (v4 === null) return null;
    text = `${text.slice(0, lastColon + 1)}${Math.floor(v4 / 65_536).toString(16)}:${(v4 % 65_536).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] === '' ? [] : (halves[0] ?? '').split(':');
  const rest = halves.length === 2 ? (halves[1] === '' ? [] : (halves[1] ?? '').split(':')) : [];
  const missing = 8 - head.length - rest.length;
  if ((halves.length === 1 && missing !== 0) || missing < 0) return null;
  const all = halves.length === 1 ? head : [...head, ...Array.from({ length: missing }, () => '0'), ...rest];
  const groups = all.map((group) => (/^[0-9a-f]{1,4}$/i.test(group) ? parseInt(group, 16) : Number.NaN));
  return groups.length === 8 && groups.every((group) => !Number.isNaN(group)) ? groups : null;
}

/**
 * Endereço que o agente nunca pode alcançar por `web_fetch` (R12): loopback, privado, link-local, metadata de
 * nuvem, CGNAT, multicast, reservado e os mesmos embutidos em IPv6 (v4-mapped, NAT64). Em dúvida, bloqueia.
 */
export function isForbiddenAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const value = ipv4ToInt(address);
    return value === null || V4_BLOCKS.some(([base, bits]) => inBlock(value, base, bits));
  }
  if (family === 6) {
    const groups = ipv6Groups(address);
    if (groups === null) return true;
    const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = groups;
    if (groups.every((group) => group === 0)) return true; // ::
    if (groups.slice(0, 7).every((group) => group === 0) && g7 === 1) return true; // ::1
    if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7
    if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10
    if ((g0 & 0xff00) === 0xff00) return true; // multicast
    const embeddedV4 = g6 * 65_536 + g7;
    const mapped = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff;
    const compat = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;
    const nat64 = g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;
    if (mapped || compat || nat64) return V4_BLOCKS.some(([base, bits]) => inBlock(embeddedV4, base, bits)) || compat;
    if (g0 === 0x2002) return true; // 6to4: o v4 embutido pode ser interno
    if (g0 === 0x2001 && g1 === 0) return true; // Teredo
    return false;
  }
  return true;
}

/** Só `http`/`https`, sem credenciais na URL, host presente e porta comum de web. */
export function validateFetchUrl(raw: string): URL | string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'URL inválida.';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'Só URLs http e https são permitidas.';
  if (url.username !== '' || url.password !== '') return 'URLs com credenciais não são permitidas.';
  if (url.hostname === '') return 'URL sem host.';
  return url;
}
