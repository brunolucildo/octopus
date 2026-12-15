import { PiggyBank } from "lucide-react";
import { Button } from "@/components/ui/button";
import { setMascotVisible, useMascotVisible } from "../preference";

/**
 * Esconde ou mostra a Palmeirinha. O rótulo muda e não há `aria-pressed`: os dois juntos fariam o
 * leitor de tela anunciar o estado duas vezes. No mobile só o ícone aparece (o nome fica `sr-only`).
 */
export function MascotToggle() {
  const visible = useMascotVisible();
  return (
    <Button type="button" variant="ghost" onClick={() => setMascotVisible(!visible)}>
      <PiggyBank aria-hidden="true" />
      <span className="sr-only sm:not-sr-only">
        {visible ? "Esconder a Palmeirinha" : "Mostrar a Palmeirinha"}
      </span>
    </Button>
  );
}
