import { Loader2 } from "lucide-react";
import { useEffect, useId, useState, type FormEvent } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError } from "@/lib/api-client";
import { useLogin, useRegister } from "../hooks";
import { PasswordInput } from "./password-input";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, USER_NAME_MAX_LENGTH } from "../types";

type Mode = "login" | "register";

/** Texto da espera pedida pela API em `429`: segundos até 1 minuto, depois minutos arredondados para cima. */
export function formatWait(seconds: number): string {
  if (seconds <= 60) return `${seconds} s`;
  return `${Math.ceil(seconds / 60)} min`;
}

export function describeAuthError(error: unknown, mode: Mode): string {
  if (error instanceof ApiError) {
    if (error.status === 429) {
      const wait = error.retryAfterSeconds;
      return wait === undefined
        ? "Muitas tentativas. Tente novamente em instantes."
        : `Muitas tentativas. Tente novamente em ${formatWait(wait)}.`;
    }
    return error.message;
  }
  return mode === "login" ? "Não foi possível entrar." : "Não foi possível criar a conta.";
}

type AuthPageProps = {
  /** A sessão acabou durante o uso: avisa antes do formulário. */
  expired?: boolean;
  /** Chamado depois de entrar (limpa o aviso de sessão expirada). */
  onAuthenticated?: () => void;
};

/** Telas Entrar e Criar conta (spec 0014, R10). O texto digitado é mantido quando a API recusa. */
export function AuthPage({ expired = false, onAuthenticated }: AuthPageProps) {
  const ids = useId();
  const login = useLogin();
  const register = useRegister();
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  const pending = login.isPending || register.isPending;
  const isRegister = mode === "register";
  const title = isRegister ? "Criar conta" : "Entrar";

  useEffect(() => {
    document.title = `${title} · Multi-Agents`;
  }, [title]);

  function switchMode() {
    setMode(isRegister ? "login" : "register");
    setError(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    if (email.trim() === "" || password === "") {
      setError("Informe o e-mail e a senha.");
      return;
    }
    if (isRegister && password.length < PASSWORD_MIN_LENGTH) {
      setError(`A senha deve ter no mínimo ${PASSWORD_MIN_LENGTH} caracteres.`);
      return;
    }

    setError(null);
    try {
      const credentials = { email: email.trim(), password };
      if (isRegister) {
        await register.mutateAsync({ ...credentials, ...(name.trim() === "" ? {} : { name: name.trim() }) });
      }
      await login.mutateAsync(credentials);
      onAuthenticated?.();
    } catch (cause) {
      setError(describeAuthError(cause, mode));
    }
  }

  const errorId = `${ids}-error`;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-6 px-4 py-10">
      <div className="flex items-center gap-2.5">
        <svg viewBox="0 0 32 32" aria-hidden="true" className="size-6">
          <circle cx="16" cy="16" r="5" className="fill-primary" />
          <circle cx="16" cy="16" r="10" className="fill-none stroke-primary/50" strokeWidth="2" />
        </svg>
        <span translate="no" className="text-base font-semibold tracking-tight">
          Multi-Agents
        </span>
      </div>

      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        <p className="text-sm text-muted-foreground">
          {isRegister
            ? "Só e-mails autorizados pelo administrador podem criar conta."
            : "Use sua conta para acessar os agentes."}
        </p>
      </div>

      {expired && !isRegister && (
        <Alert>
          <AlertDescription>Sua sessão expirou. Entre novamente para continuar.</AlertDescription>
        </Alert>
      )}

      <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4" noValidate>
        {isRegister && (
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${ids}-name`}>Nome (opcional)</Label>
            <Input
              id={`${ids}-name`}
              value={name}
              maxLength={USER_NAME_MAX_LENGTH}
              onChange={(event) => setName(event.target.value)}
              autoComplete="name"
              disabled={pending}
            />
          </div>
        )}

        <div className="flex flex-col gap-2">
          <Label htmlFor={`${ids}-email`}>E-mail</Label>
          <Input
            id={`${ids}-email`}
            type="email"
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              if (error) setError(null);
            }}
            autoComplete="username"
            aria-invalid={error !== null}
            aria-describedby={error ? errorId : undefined}
            disabled={pending}
          />
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor={`${ids}-password`}>Senha</Label>
          <PasswordInput
            id={`${ids}-password`}
            value={password}
            maxLength={PASSWORD_MAX_LENGTH}
            onChange={(event) => {
              setPassword(event.target.value);
              if (error) setError(null);
            }}
            autoComplete={isRegister ? "new-password" : "current-password"}
            aria-invalid={error !== null}
            aria-describedby={isRegister ? `${ids}-hint${error ? ` ${errorId}` : ""}` : error ? errorId : undefined}
            disabled={pending}
          />
          {isRegister && (
            <p id={`${ids}-hint`} className="text-xs text-muted-foreground">
              De {PASSWORD_MIN_LENGTH} a {PASSWORD_MAX_LENGTH} caracteres.
            </p>
          )}
        </div>

        {error && (
          <p id={errorId} role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        <Button type="submit" disabled={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden="true" />}
          {pending ? (isRegister ? "Criando conta…" : "Entrando…") : title}
        </Button>
      </form>

      <button
        type="button"
        onClick={switchMode}
        disabled={pending}
        className="self-start rounded-sm text-sm text-primary underline underline-offset-4 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        {isRegister ? "Já tenho conta. Entrar" : "Não tenho conta. Criar conta"}
      </button>
    </main>
  );
}
