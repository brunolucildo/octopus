import { useEffect } from "react";
import { cn } from "@/lib/utils";
import type { ChatCommand } from "../commands";

export function commandOptionId(listboxId: string, name: string): string {
  return `${listboxId}-${name}`;
}

type CommandPopupProps = {
  id: string;
  commands: readonly ChatCommand[];
  activeIndex: number;
  onSelect: (command: ChatCommand) => void;
};

/**
 * Lista de comandos do chat (spec 0021): `listbox` ligado ao campo por `aria-controls`/`aria-activedescendant`.
 * O foco nunca sai do campo; `onMouseDown` impede o campo de perder o foco antes do clique ser tratado (R5).
 */
export function CommandPopup({ id, commands, activeIndex, onSelect }: CommandPopupProps) {
  const activeName = commands[Math.min(activeIndex, commands.length - 1)]?.name;

  // O item destacado por ↑/↓ precisa ficar visível dentro da área rolável (R3).
  useEffect(() => {
    if (activeName !== undefined) {
      document.getElementById(commandOptionId(id, activeName))?.scrollIntoView({ block: "nearest" });
    }
  }, [id, activeName]);

  return (
    <div className="absolute inset-x-0 bottom-full z-50 mb-2 max-h-60 overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md">
      {commands.length === 0 ? (
        <p className="px-3 py-2 text-sm text-muted-foreground">Nenhum comando encontrado.</p>
      ) : (
        <ul id={id} role="listbox" aria-label="Comandos">
          {commands.map((command, index) => {
            const active = index === activeIndex;
            return (
              <li
                key={command.name}
                id={commandOptionId(id, command.name)}
                role="option"
                aria-selected={active}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onSelect(command)}
                className={cn(
                  "flex cursor-pointer flex-wrap items-baseline gap-x-3 rounded-sm border-l-2 border-transparent px-3 py-2 text-sm",
                  active && "border-primary bg-accent",
                )}
              >
                <span className="font-mono font-medium">/{command.name}</span>
                <span className="text-muted-foreground">{command.description}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
