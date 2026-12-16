import { INestApplication, RequestMethod } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import { IS_PUBLIC_KEY } from './../../src/modules/auth/interface/http/public.decorator.js';

/** `all` é o `@All()` do endpoint MCP: um único handler para todos os verbos (spec 0016). */
type Verb = 'get' | 'post' | 'put' | 'delete' | 'patch' | 'all';

const VERBS = new Map<number, Verb>([
  [RequestMethod.GET, 'get'],
  [RequestMethod.POST, 'post'],
  [RequestMethod.PUT, 'put'],
  [RequestMethod.DELETE, 'delete'],
  [RequestMethod.PATCH, 'patch'],
  [RequestMethod.ALL, 'all'],
]);

export const SAMPLE_UUID = '00000000-0000-4000-8000-0000000000aa';

export type Route = { verb: Verb; path: string; isPublic: boolean };

export function routeLabel(route: Route): string {
  return `${route.verb.toUpperCase()} ${route.path}`;
}

/** Verbo HTTP para exercitar a rota: o `@All()` responde a qualquer um, então usamos `post`. */
export function requestVerb(route: Route): Exclude<Verb, 'all'> {
  return route.verb === 'all' ? 'post' : route.verb;
}

function joinPath(...parts: string[]): string {
  const joined = parts
    .map((part) => part.replace(/^\/+|\/+$/g, ''))
    .filter((part) => part !== '')
    .join('/');
  return `/${joined}`.replaceAll(/:[A-Za-z]+/g, SAMPLE_UUID);
}

/** Enumera as rotas **registradas** nos controllers da aplicação (não uma lista escrita à mão). */
export function discoverRoutes(app: INestApplication): Route[] {
  const routes: Route[] = [];
  for (const module of app.get(ModulesContainer).values()) {
    for (const wrapper of module.controllers.values()) {
      const controller = wrapper.metatype;
      if (!controller) continue;
      const basePath = (Reflect.getMetadata('path', controller) as string | string[] | undefined) ?? '';
      const proto = controller.prototype as Record<string, unknown>;
      for (const name of Object.getOwnPropertyNames(proto)) {
        const handler = proto[name];
        if (typeof handler !== 'function') continue;
        const method = Reflect.getMetadata('method', handler) as number | undefined;
        if (method === undefined) continue;
        const verb = VERBS.get(method);
        if (!verb) throw new Error(`Método HTTP sem teste na matriz: ${controller.name}.${name}`);
        const routePath = (Reflect.getMetadata('path', handler) as string | string[] | undefined) ?? '';
        const isPublic =
          Reflect.getMetadata(IS_PUBLIC_KEY, handler) === true || Reflect.getMetadata(IS_PUBLIC_KEY, controller) === true;
        routes.push({ verb, path: joinPath(String(basePath), String(routePath)), isPublic });
      }
    }
  }
  return routes;
}
