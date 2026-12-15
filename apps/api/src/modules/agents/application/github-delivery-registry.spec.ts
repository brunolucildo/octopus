import { DELIVERY_TTL_MS, GithubDeliveryRegistry } from './github-delivery-registry.js';

function setup() {
  let now = 1_000;
  return { registry: new GithubDeliveryRegistry(() => now), advance: (ms: number) => (now += ms) };
}

describe('GithubDeliveryRegistry', () => {
  it('aceita uma vez e recusa a mesma entrega ou o mesmo objeto', () => {
    const { registry } = setup();
    expect(registry.claim('d1', 'issue:1')).toBe(true);
    expect(registry.claim('d1', 'issue:2')).toBe(false);
    expect(registry.claim('d2', 'issue:1')).toBe(false);
    expect(registry.claim('d3', 'issue:3')).toBe(true);
  });

  it('sem id de entrega vale só o objeto', () => {
    const { registry } = setup();
    expect(registry.claim(null, 'issue:1')).toBe(true);
    expect(registry.claim(null, 'issue:1')).toBe(false);
  });

  it('release devolve as duas marcas', () => {
    const { registry } = setup();
    registry.claim('d1', 'issue:1');
    registry.release('d1', 'issue:1');
    expect(registry.claim('d1', 'issue:1')).toBe(true);
  });

  it('expira depois de 24 h', () => {
    const { registry, advance } = setup();
    registry.claim('d1', 'issue:1');
    advance(DELIVERY_TTL_MS - 1);
    expect(registry.claim('d1', 'issue:1')).toBe(false);
    advance(2);
    expect(registry.claim('d1', 'issue:1')).toBe(true);
  });
});
