import { Info } from "lucide-react";
import { AppHeader } from "@/components/app-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { FileSourcesUploader } from "@/features/rag/components/file-sources-uploader";
import { SearchPanel } from "@/features/rag/components/search-panel";
import { SourcesList } from "@/features/rag/components/sources-list";
import { TextSourceForm } from "@/features/rag/components/text-source-form";
import { MascotToggle } from "@/features/mascot/components/mascot-toggle";
import { useSourcesQuery } from "@/features/rag/hooks";

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
        {description && (
          <p className="mt-1 max-w-prose text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      {children}
    </section>
  );
}

/** Base de conhecimento (spec 0011): ingestão de texto e arquivos, fontes e teste de busca. */
export function RagPage() {
  const sources = useSourcesQuery();
  const count = sources.data?.length;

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
        className="mx-auto flex w-full max-w-5xl flex-col gap-10 px-4 pt-8 pb-20 outline-none sm:px-6 sm:pt-10 sm:pb-20"
      >
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-balance">
            Base de conhecimento
          </h1>
          <p className="mt-1 max-w-prose text-muted-foreground">
            Cole textos ou envie arquivos para os agentes consultarem com a tool{" "}
            <code translate="no" className="font-mono text-[0.9em] text-foreground">
              search_knowledge
            </code>
            .
          </p>
        </div>

        <Alert>
          <Info aria-hidden="true" />
          <AlertTitle>Os dados ficam só em memória</AlertTitle>
          <AlertDescription>
            A base roda no Pinecone Local (Docker). Se o container for recriado, as fontes somem e é
            preciso ingerir de novo.
          </AlertDescription>
        </Alert>

        <div className="grid gap-10 lg:grid-cols-2">
          <Section title="Colar texto" description="O texto é dividido em trechos e indexado.">
            <TextSourceForm />
          </Section>
          <Section
            title="Enviar arquivos"
            description="Markdown, texto, PDF com texto e documentos do Word."
          >
            <FileSourcesUploader />
          </Section>
        </div>

        <Section title="Fontes ingeridas">
          <p aria-live="polite" className="-mt-2 text-sm text-muted-foreground tabular-nums">
            {count === undefined ? "" : count === 1 ? "1 fonte" : `${count} fontes`}
          </p>
          <SourcesList />
        </Section>

        <Section
          title="Testar a busca"
          description="Veja os trechos que um agente receberia para uma pergunta."
        >
          <SearchPanel />
        </Section>
      </main>
    </div>
  );
}
