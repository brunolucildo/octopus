import { describe, expect, it, vi } from 'vitest';
import { htmlToText, SafeFetcher, type Resolver, type Transport } from './safe-fetcher.js';

const html = (body: string) => ({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: new TextEncoder().encode(body) });
const publicResolver: Resolver = async () => [{ address: '93.184.216.34', family: 4 }];

describe('SafeFetcher', () => {
  it('busca página pública, converte HTML em texto e usa o IP validado', async () => {
    const transport = vi.fn<Transport>(async () => html('<html><script>x()</script><p>Olá &amp; mundo</p></html>'));
    const result = await new SafeFetcher(publicResolver, transport).fetch('https://example.com/a');
    expect(result).toMatchObject({ ok: true, text: 'Olá & mundo', truncated: false });
    expect(transport.mock.calls[0]?.[1]).toEqual({ address: '93.184.216.34', family: 4 });
  });

  it.each(['http://127.0.0.1/', 'http://169.254.169.254/latest/meta-data', 'http://[::1]/', 'file:///etc/passwd'])(
    'bloqueia %s sem abrir conexão',
    async (url) => {
      const transport = vi.fn<Transport>();
      const resolver: Resolver = async (host) => [{ address: host === '[::1]' || host === '::1' ? '::1' : host, family: host.includes(':') ? 6 : 4 }];
      const result = await new SafeFetcher(resolver, transport).fetch(url);
      expect(result.ok).toBe(false);
      expect(transport).not.toHaveBeenCalled();
    },
  );

  it('bloqueia host público cujo DNS aponta para IP interno (rebinding) ou mistura públicos e privados', async () => {
    const transport = vi.fn<Transport>();
    const internal: Resolver = async () => [{ address: '10.0.0.5', family: 4 }];
    const mixed: Resolver = async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ];
    expect((await new SafeFetcher(internal, transport).fetch('https://evil.example/')).ok).toBe(false);
    expect((await new SafeFetcher(mixed, transport).fetch('https://evil.example/')).ok).toBe(false);
    expect(transport).not.toHaveBeenCalled();
  });

  it('revalida o destino de cada redirect', async () => {
    const resolver: Resolver = async (host) => [{ address: host === 'internal.example' ? '10.0.0.5' : '93.184.216.34', family: 4 }];
    const transport = vi.fn<Transport>(async () => ({ status: 302, headers: { location: 'http://internal.example/admin' }, body: new Uint8Array() }));
    const result = await new SafeFetcher(resolver, transport).fetch('https://example.com/');
    expect(result.ok).toBe(false);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('para após 3 redirects', async () => {
    const transport = vi.fn<Transport>(async () => ({ status: 302, headers: { location: 'https://example.com/loop' }, body: new Uint8Array() }));
    const result = await new SafeFetcher(publicResolver, transport).fetch('https://example.com/');
    expect(result).toEqual({ ok: false, reason: 'Redirecionamentos demais.' });
    expect(transport).toHaveBeenCalledTimes(4);
  });

  it('recusa tipos não textuais, status de erro e falhas de rede', async () => {
    const binary: Transport = async () => ({ status: 200, headers: { 'content-type': 'application/zip' }, body: new Uint8Array() });
    expect((await new SafeFetcher(publicResolver, binary).fetch('https://example.com/a.zip')).ok).toBe(false);
    const notFound: Transport = async () => ({ status: 404, headers: {}, body: new Uint8Array() });
    expect((await new SafeFetcher(publicResolver, notFound).fetch('https://example.com/x')).ok).toBe(false);
    const broken: Transport = async () => {
      throw new Error('ECONNRESET');
    };
    expect((await new SafeFetcher(publicResolver, broken).fetch('https://example.com/x')).ok).toBe(false);
  });

  it('corta o texto longo e avisa', async () => {
    const transport: Transport = async () => html(`<p>${'a'.repeat(20_000)}</p>`);
    const result = await new SafeFetcher(publicResolver, transport).fetch('https://example.com/');
    expect(result.ok && result.truncated).toBe(true);
    expect(result.ok && result.text.length).toBe(6_000);
  });
});

describe('htmlToText', () => {
  it('remove scripts, estilos e comentários', () => {
    expect(htmlToText('<style>a{}</style><!-- c --><h1>Título</h1><p>Texto</p>')).toBe('Título\nTexto');
  });
});
