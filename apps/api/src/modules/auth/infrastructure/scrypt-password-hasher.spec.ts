import { ScryptPasswordHasher } from './scrypt-password-hasher.js';

const cheap = { N: 16, r: 1, p: 1 };

describe('ScryptPasswordHasher', () => {
  it('guarda hash com sal e parâmetros, nunca a senha', async () => {
    const hash = await new ScryptPasswordHasher(cheap).hash('senha-secreta-123');
    expect(hash.startsWith('scrypt$16$1$1$')).toBe(true);
    expect(hash).not.toContain('senha-secreta-123');
  });

  it('a mesma senha gera hashes diferentes (sal por usuário) e ambos verificam', async () => {
    const hasher = new ScryptPasswordHasher(cheap);
    const [a, b] = await Promise.all([hasher.hash('senha-secreta-123'), hasher.hash('senha-secreta-123')]);
    expect(a).not.toBe(b);
    expect(await hasher.verify('senha-secreta-123', a)).toBe(true);
    expect(await hasher.verify('senha-secreta-123', b)).toBe(true);
  });

  it('senha errada e hash malformado não verificam', async () => {
    const hasher = new ScryptPasswordHasher(cheap);
    const hash = await hasher.hash('senha-secreta-123');
    expect(await hasher.verify('outra-senha-456', hash)).toBe(false);
    expect(await hasher.verify('senha-secreta-123', 'texto-qualquer')).toBe(false);
    expect(await hasher.verify('senha-secreta-123', 'scrypt$x$y$z$a$b')).toBe(false);
  });

  it('verifica hashes feitos com outros parâmetros (o custo pode subir sem invalidar senhas)', async () => {
    const old = await new ScryptPasswordHasher({ N: 16, r: 1, p: 1 }).hash('senha-secreta-123');
    expect(await new ScryptPasswordHasher({ N: 32, r: 2, p: 1 }).verify('senha-secreta-123', old)).toBe(true);
  });
});
