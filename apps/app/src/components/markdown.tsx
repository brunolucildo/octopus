import type { ComponentProps } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";

/**
 * Markdown de conteúdo não confiável (entrada do usuário, texto do modelo): HTML cru nunca é
 * interpretado (aparece como texto), imagens não carregam e links só valem para http(s)/mailto.
 */
const SAFE_URL = /^(https?:|mailto:)/i;

function Link({ href, children }: ComponentProps<"a">) {
  if (!href || !SAFE_URL.test(href)) return <>{children}</>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className="text-primary underline underline-offset-2 hover:no-underline"
    >
      {children}
    </a>
  );
}

const components: Components = {
  a: Link,
  // Imagem remota vazaria o IP de quem lê: mostra só o texto alternativo.
  img: ({ alt }) => (alt ? <span>{alt}</span> : null),
  p: ({ children }) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
  h1: ({ children }) => (
    <h1 className="mt-4 mb-2 text-base font-semibold first:mt-0">{children}</h1>
  ),
  h2: ({ children }) => (
    <h2 className="mt-4 mb-2 text-[0.9375rem] font-semibold first:mt-0">{children}</h2>
  ),
  h3: ({ children }) => (
    <h3 className="mt-3 mb-1.5 text-sm font-semibold first:mt-0">{children}</h3>
  ),
  h4: ({ children }) => <h4 className="mt-3 mb-1.5 text-sm font-medium first:mt-0">{children}</h4>,
  h5: ({ children }) => <h5 className="mt-3 mb-1.5 text-sm font-medium first:mt-0">{children}</h5>,
  h6: ({ children }) => <h6 className="mt-3 mb-1.5 text-sm font-medium first:mt-0">{children}</h6>,
  ul: ({ children }) => <ul className="my-2 list-disc pl-5 first:mt-0 last:mb-0">{children}</ul>,
  ol: ({ children }) => <ol className="my-2 list-decimal pl-5 first:mt-0 last:mb-0">{children}</ol>,
  li: ({ children }) => <li className="my-0.5">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="my-2 border-l-2 pl-3 text-muted-foreground">{children}</blockquote>
  ),
  hr: () => <hr className="my-3 border-border" />,
  pre: ({ children }) => (
    <pre className="my-2 overflow-x-auto rounded-md border bg-background px-3 py-2 font-mono text-[0.8125rem] leading-relaxed whitespace-pre [&_code]:rounded-none [&_code]:bg-transparent [&_code]:p-0">
      {children}
    </pre>
  ),
  // Inline ganha o fundo; dentro de `pre` o bloco o zera.
  code: ({ children, className }) => (
    <code
      translate="no"
      className={cn("rounded bg-muted px-1 py-0.5 font-mono text-[0.8125rem]", className)}
    >
      {children}
    </code>
  ),
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto">
      <table className="w-full border-collapse text-left text-[0.8125rem]">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border px-2 py-1 font-medium">{children}</th>,
  td: ({ children }) => <td className="border px-2 py-1">{children}</td>,
  input: (props) => <input {...props} disabled className="mr-1.5 align-middle" />,
};

export function Markdown({ children, className }: { children: string; className?: string }) {
  return (
    <div className={cn("min-w-0 wrap-anywhere", className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  );
}
