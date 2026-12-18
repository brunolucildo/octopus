/** Ações locais do chat acionadas por `/nome` (spec 0021). Rodam no navegador; nada vai à API nem ao Jev. */
export type ChatCommandAction = "clear" | "agents" | "help";

export type ChatCommand = {
  /** Nome sem a barra, em minúsculas e sem acento. */
  name: string;
  description: string;
  action: ChatCommandAction;
};

/** Catálogo inicial, em ordem alfabética (R1). Novo comando = nova linha aqui (R14). */
export const CHAT_COMMANDS: readonly ChatCommand[] = [
  { name: "agentes", description: "Ir para a lista de agentes", action: "agents" },
  { name: "ajuda", description: "Mostrar os comandos disponíveis", action: "help" },
  { name: "limpar", description: "Limpar a conversa na tela", action: "clear" },
];

/** Minúsculas e sem acento, para comparar o que o operador digita com o nome do comando. */
function normalize(text: string): string {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

/**
 * Texto depois da barra quando o valor inteiro do campo é um "token de comando" (`/` + caracteres sem
 * espaço, tabulação ou quebra de linha); `null` caso contrário (R1).
 */
export function commandToken(value: string): string | null {
  return /^\/\S*$/.test(value) ? value.slice(1) : null;
}

/** Comandos cujo nome começa com o texto digitado (R2). */
export function filterCommands(
  query: string,
  commands: readonly ChatCommand[] = CHAT_COMMANDS,
): ChatCommand[] {
  const wanted = normalize(query);
  return commands.filter((command) => command.name.startsWith(wanted));
}

/** Comando do catálogo se o texto é exatamente `/<nome>` (pontas aparadas); senão `null` e vai como mensagem comum (R7, R8). */
export function parseLocalCommand(
  text: string,
  commands: readonly ChatCommand[] = CHAT_COMMANDS,
): ChatCommand | null {
  const token = commandToken(text.trim());
  if (token === null) return null;
  const name = normalize(token);
  return commands.find((command) => command.name === name) ?? null;
}

/** Texto da mensagem local de `/ajuda`, gerado do catálogo. */
export function helpText(commands: readonly ChatCommand[] = CHAT_COMMANDS): string {
  return ["Comandos disponíveis:", ...commands.map((c) => `/${c.name} — ${c.description}`)].join("\n");
}
