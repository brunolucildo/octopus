import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'auth:isPublic';

/** Marca uma rota como pública. Sem ela, toda rota exige sessão (default-deny, R4). */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
