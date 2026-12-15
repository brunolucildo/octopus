import type { User } from '../../domain/user.js';

export interface UsersRepository {
  findByEmail(email: string): Promise<User | null>;
  findById(id: string): Promise<User | null>;
  /** Lança `EmailAlreadyRegisteredError` se o e-mail já existe. */
  create(user: User): Promise<User>;
}

export const USERS_REPOSITORY = Symbol('USERS_REPOSITORY');
