import { INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { RUNS_REPOSITORY } from './../src/modules/agents/application/ports/runs.repository.js';
import { AUTH_CLOCK, AUTH_CONFIG } from './../src/modules/auth/application/auth-runtime.js';
import { PASSWORD_HASHER, type PasswordHasher } from './../src/modules/auth/application/ports/password-hasher.js';
import { SESSIONS_REPOSITORY } from './../src/modules/auth/application/ports/sessions.repository.js';
import { USERS_REPOSITORY } from './../src/modules/auth/application/ports/users.repository.js';
import { SignupAllowlist } from './../src/modules/auth/domain/signup-allowlist.js';
import { ScryptPasswordHasher } from './../src/modules/auth/infrastructure/scrypt-password-hasher.js';
import { InMemoryUsersRepository, InMemorySessionsRepository } from './support/auth.js';
import { InMemoryRunsRepository } from './support/in-memory-runs.repository.js';
import { useTestWebSockets } from './support/websocket.js';

const PASSWORD = 'senha-de-teste-123';
const HOUR = 3_600_000;

/** Hasher barato que conta as verificações: prova que conta inexistente também paga o custo (R3). */
class CountingHasher implements PasswordHasher {
  verifyCalls = 0;
  private readonly inner = new ScryptPasswordHasher({ N: 16, r: 1, p: 1 });
  hash(password: string) {
    return this.inner.hash(password);
  }
  verify(password: string, hash: string) {
    this.verifyCalls += 1;
    return this.inner.verify(password, hash);
  }
}

describe('Autenticação (e2e)', () => {
  let app: INestApplication<App>;
  let users: InMemoryUsersRepository;
  let sessions: InMemorySessionsRepository;
  let hasher: CountingHasher;
  let now: number;

  async function boot(allowlist: string) {
    users = new InMemoryUsersRepository();
    sessions = new InMemorySessionsRepository();
    hasher = new CountingHasher();
    now = Date.UTC(2026, 11, 15, 12, 0, 0);
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(USERS_REPOSITORY)
      .useValue(users)
      .overrideProvider(SESSIONS_REPOSITORY)
      .useValue(sessions)
      .overrideProvider(PASSWORD_HASHER)
      .useValue(hasher)
      .overrideProvider(AUTH_CLOCK)
      .useValue(() => now)
      .overrideProvider(AUTH_CONFIG)
      .useValue({ signupAllowlist: SignupAllowlist.parse(allowlist), sessionTtlMs: 168 * HOUR, secureCookie: false })
      .overrideProvider(RUNS_REPOSITORY)
      .useValue(new InMemoryRunsRepository())
      .compile();
    app = moduleFixture.createNestApplication();
    useTestWebSockets(app);
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    // Permite simular IPs diferentes com X-Forwarded-For.
    (app.getHttpAdapter().getInstance() as { set(name: string, value: unknown): void }).set('trust proxy', true);
    await app.init();
  }

  const server = () => app.getHttpServer();
  const register = (email: string, password = PASSWORD, ip = '10.0.0.1') =>
    request(server()).post('/auth/register').set('X-Forwarded-For', ip).send({ email, password, name: 'Ana' });
  const login = (email: string, password: string, ip = '10.0.0.1') =>
    request(server()).post('/auth/login').set('X-Forwarded-For', ip).send({ email, password });
  const cookieOf = (res: request.Response): string => {
    const header = res.headers['set-cookie'] as unknown as string[] | undefined;
    return (header?.[0] ?? '').split(';')[0] ?? '';
  };

  afterEach(async () => {
    await app.close();
  });

  describe('cadastro (R1, R2, R5)', () => {
    beforeEach(() => boot('@example.com'));

    it('cria a conta sem devolver hash nem senha e guarda só o hash', async () => {
      const res = await register('Ana@Example.com').expect(201);

      expect(res.body).toEqual({ id: expect.any(String), email: 'ana@example.com', name: 'Ana' });
      const stored = [...users.users.values()][0];
      expect(stored?.passwordHash.startsWith('scrypt$')).toBe(true);
      expect(stored?.passwordHash).not.toContain(PASSWORD);
      expect(JSON.stringify(res.body)).not.toContain('scrypt');
    });

    it('e-mail fora da allowlist e subdomínio recebem 403 e nenhuma conta é criada', async () => {
      await register('ana@outro.com').expect(403);
      await register('ana@filial.example.com').expect(403);
      expect(users.users.size).toBe(0);
    });

    it('e-mail permitido já cadastrado recebe 409 genérico', async () => {
      await register('ana@example.com').expect(201);
      const res = await register('ana@example.com').expect(409);
      expect(res.body.message).toBe('Não foi possível criar a conta.');
    });

    it('senha com 9 ou 129 caracteres recebe 400 com a mensagem do limite', async () => {
      const short = await register('ana@example.com', '123456789').expect(400);
      const long = await register('ana@example.com', 'x'.repeat(129)).expect(400);
      expect(JSON.stringify(short.body.message)).toContain('no mínimo 10');
      expect(JSON.stringify(long.body.message)).toContain('no máximo 128');
    });

    it('e-mail inválido recebe 400', async () => {
      await register('não-é-email').expect(400);
    });

    it('limita cadastros por IP (10 por hora), inclusive os recusados', async () => {
      for (let i = 0; i < 10; i += 1) await register(`x${i}@outro.com`, PASSWORD, '10.0.0.9').expect(403);
      const res = await register('ana@example.com', PASSWORD, '10.0.0.9').expect(429);
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
      await register('ana@example.com', PASSWORD, '10.0.0.10').expect(201);
    });
  });

  it('com a allowlist vazia o cadastro fica fechado (403) e nenhuma conta nasce', async () => {
    await boot('');
    await register('ana@example.com').expect(403);
    expect(users.users.size).toBe(0);
  });

  describe('login, sessão e logout (R3, R7, R8)', () => {
    beforeEach(async () => {
      await boot('@example.com');
      await register('ana@example.com').expect(201);
    });

    it('abre a sessão num cookie HttpOnly SameSite=Lax e não devolve o token no corpo', async () => {
      const res = await login('ana@example.com', PASSWORD).expect(200);

      const cookie = (res.headers['set-cookie'] as unknown as string[])[0] ?? '';
      expect(cookie).toMatch(/^session=[A-Za-z0-9_-]{40,}/);
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('SameSite=Lax');
      expect(cookie).not.toContain('Secure');
      expect(res.body).toEqual({ id: expect.any(String), email: 'ana@example.com', name: 'Ana' });
      expect(JSON.stringify(res.body)).not.toContain(cookieOf(res).slice('session='.length));
      // O servidor guarda só o hash do token.
      expect([...sessions.sessions.keys()].every((id) => /^[0-9a-f]{64}$/.test(id))).toBe(true);
    });

    it('GET /auth/me devolve o usuário da sessão', async () => {
      const cookie = cookieOf(await login('ana@example.com', PASSWORD));
      const res = await request(server()).get('/auth/me').set('Cookie', cookie).expect(200);
      expect(res.body.email).toBe('ana@example.com');
    });

    it('e-mail inexistente e senha errada recebem a mesma resposta 401 e ambos pagam o custo do hash', async () => {
      const before = hasher.verifyCalls;
      const wrongPassword = await login('ana@example.com', 'senha-errada-999').expect(401);
      const unknownEmail = await login('ninguem@example.com', PASSWORD).expect(401);

      expect(unknownEmail.body).toEqual(wrongPassword.body);
      expect(wrongPassword.body.message).toBe('E-mail ou senha inválidos.');
      expect(hasher.verifyCalls - before).toBe(2);
    });

    it('logout revoga no servidor: a credencial antiga deixa de valer', async () => {
      const cookie = cookieOf(await login('ana@example.com', PASSWORD));
      await request(server()).post('/auth/logout').set('Cookie', cookie).expect(204);
      await request(server()).get('/auth/me').set('Cookie', cookie).expect(401);
    });

    it('sessão além do TTL deixa de valer', async () => {
      const cookie = cookieOf(await login('ana@example.com', PASSWORD));
      now += 168 * HOUR + 1;
      await request(server()).get('/auth/me').set('Cookie', cookie).expect(401);
    });

    it('sem cookie ou com cookie inválido, /auth/me e logout recebem 401', async () => {
      await request(server()).get('/auth/me').expect(401);
      await request(server()).get('/auth/me').set('Cookie', 'session=invalido').expect(401);
      await request(server()).post('/auth/logout').expect(401);
    });

    it('expurga sessões vencidas há mais de 24 h ao entrar', async () => {
      sessions.sessions.set('antiga', {
        id: 'antiga',
        userId: 'u',
        createdAt: new Date(now - 200 * HOUR),
        expiresAt: new Date(now - 25 * HOUR),
        revokedAt: null,
      });
      await login('ana@example.com', PASSWORD).expect(200);
      await vi.waitFor(() => expect(sessions.sessions.has('antiga')).toBe(false));
    });

    it('não registra senha, hash nem credencial no log durante cadastro e login', async () => {
      const written: string[] = [];
      const spies = [process.stdout, process.stderr].map((stream) =>
        vi.spyOn(stream, 'write').mockImplementation((chunk: unknown) => {
          written.push(String(chunk));
          return true;
        }),
      );
      try {
        await register('bia@example.com', 'outra-senha-456').expect(201);
        const res = await login('bia@example.com', 'outra-senha-456').expect(200);
        const token = cookieOf(res).slice('session='.length);
        const output = written.join('\n');
        expect(output).not.toContain('outra-senha-456');
        expect(output).not.toContain('scrypt$');
        expect(output).not.toContain(token);
        expect(output).not.toContain('bia@example.com');
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
    });
  });

  describe('força bruta (R6)', () => {
    beforeEach(async () => {
      await boot('@example.com');
      await register('ana@example.com').expect(201);
    });

    it('5 falhas do mesmo par e-mail+IP bloqueiam a 6ª tentativa, mesmo com a senha certa', async () => {
      for (let i = 0; i < 5; i += 1) await login('ana@example.com', 'errada-123456', '10.1.1.1').expect(401);

      const blocked = await login('ana@example.com', PASSWORD, '10.1.1.1').expect(429);
      expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    });

    it('falhas vindas de outro IP não travam o dono da conta', async () => {
      for (let i = 0; i < 5; i += 1) await login('ana@example.com', 'errada-123456', '10.2.2.2').expect(401);
      await login('ana@example.com', PASSWORD, '10.3.3.3').expect(200);
    });

    it('30 falhas do mesmo IP com e-mails diferentes bloqueiam esse IP', async () => {
      for (let i = 0; i < 30; i += 1) await login(`x${i}@example.com`, 'errada-123456', '10.4.4.4').expect(401);
      await login('ana@example.com', PASSWORD, '10.4.4.4').expect(429);
    });

    it('volta a aceitar depois de 15 minutos e o login correto zera o contador do par', async () => {
      for (let i = 0; i < 5; i += 1) await login('ana@example.com', 'errada-123456', '10.5.5.5').expect(401);
      now += 15 * 60_000 + 1;
      await login('ana@example.com', PASSWORD, '10.5.5.5').expect(200);
      for (let i = 0; i < 4; i += 1) await login('ana@example.com', 'errada-123456', '10.5.5.5').expect(401);
      await login('ana@example.com', PASSWORD, '10.5.5.5').expect(200);
    });
  });

  describe('CSRF (R7)', () => {
    beforeEach(async () => {
      await boot('@example.com');
      await register('ana@example.com').expect(201);
    });

    it('login com Origin fora de CORS_ORIGINS recebe 403 e não abre sessão', async () => {
      await request(server())
        .post('/auth/login')
        .set('Origin', 'http://evil.example')
        .send({ email: 'ana@example.com', password: PASSWORD })
        .expect(403);
      expect(sessions.sessions.size).toBe(0);
    });

    it('com sessão válida, requisição que altera estado de origem estranha é barrada e a do app passa', async () => {
      const cookie = cookieOf(await login('ana@example.com', PASSWORD));
      await request(server()).post('/auth/logout').set('Cookie', cookie).set('Origin', 'http://evil.example').expect(403);
      await request(server()).get('/auth/me').set('Cookie', cookie).expect(200);
      await request(server()).post('/auth/logout').set('Cookie', cookie).set('Origin', 'http://localhost:5173').expect(204);
    });
  });
});
