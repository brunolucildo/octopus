import { AppHeader } from "@/components/app-header";
import { ApiKeysPanel } from "@/features/api-keys/components/api-keys-panel";
import { MascotToggle } from "@/features/mascot/components/mascot-toggle";

/** Conta da pessoa logada (spec 0017): gerenciamento das chaves de API usadas pelo MCP. */
export function AccountPage() {
  return (
    <div className="min-h-dvh">
      <a
        href="#conteudo"
        className="sr-only rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground focus:not-sr-only focus:absolute focus:top-3 focus:left-4 focus:z-50 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        Ir para o conteúdo
      </a>
      <AppHeader>
        <MascotToggle />
      </AppHeader>

      <main
        id="conteudo"
        tabIndex={-1}
        className="mx-auto flex w-full max-w-3xl flex-col gap-10 px-4 pt-8 pb-20 outline-none sm:px-6 sm:pt-10 sm:pb-20"
      >
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-balance">Minha conta</h1>
          <p className="mt-1 max-w-prose text-muted-foreground">
            Gerencie as credenciais usadas para conectar clientes MCP à plataforma.
          </p>
        </div>

        <section className="flex flex-col gap-4">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">Chaves de API</h2>
            <p className="mt-1 max-w-prose text-sm text-muted-foreground">
              Cada chave pertence a esta conta e funciona somente no endpoint MCP. Use uma chave por
              cliente e revogue quando não precisar mais.
            </p>
          </div>
          <ApiKeysPanel />
        </section>
      </main>
    </div>
  );
}
