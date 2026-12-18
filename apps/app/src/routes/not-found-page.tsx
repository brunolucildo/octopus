import { AppHeader } from "@/components/app-header";
import { AGENTS_PATH, Link } from "@/lib/router";

export function NotFoundPage() {
  return (
    <div className="min-h-dvh">
      <AppHeader />
      <main
        id="conteudo"
        tabIndex={-1}
        className="mx-auto w-full max-w-5xl px-4 pt-8 pb-20 outline-none sm:px-6 sm:pt-10"
      >
        <h1 className="font-display text-3xl font-semibold tracking-tight text-balance">
          Página não encontrada
        </h1>
        <p className="mt-1 max-w-prose text-muted-foreground">
          O endereço que você abriu não existe neste app.
        </p>
        <Link
          to={AGENTS_PATH}
          className="mt-4 inline-flex min-h-9 items-center rounded-md text-sm font-medium text-primary underline underline-offset-4 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          Ir para Agentes
        </Link>
      </main>
    </div>
  );
}
