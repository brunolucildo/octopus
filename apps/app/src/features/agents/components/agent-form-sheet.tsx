import { Loader2 } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type MutableRefObject,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { AllowedToolsField } from "./allowed-tools-field";
import { TargetAgentField } from "./target-agent-field";
import { TemperatureField } from "./temperature-field";
import { ApiError } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import {
  FIELD_ORDER,
  buildCreatePayload,
  buildUpdatePayload,
  emptyFormValues,
  mapApiValidationErrors,
  validateForm,
  valuesFromAgent,
  type AgentFormValues,
  type FormErrors,
  type FormField,
  type TriggerKind,
} from "../form";
import { useAgentQuery, useCreateAgent, useUpdateAgent } from "../hooks";
import {
  AGENT_TEMPERATURE_STEP,
  approvalNoEffectReason,
  DEFAULT_AGENT_MODEL,
  DEFAULT_AGENT_TEMPERATURE,
  EXECUTION_MODE_HINT,
  EXECUTION_MODE_LABEL,
  GITHUB_EVENTS,
  GITHUB_EVENT_LABEL,
  JUDGE_HINT,
  JUDGE_LABEL,
  MAX_AGENT_TEMPERATURE,
  MIN_AGENT_TEMPERATURE,
  PII_MODES,
  PII_MODE_HINT,
  PII_MODE_LABEL,
  REQUIRES_APPROVAL_HINT,
  REQUIRES_APPROVAL_LABEL,
  type Agent,
  type AgentStatus,
  type ExecutionMode,
  type GithubEvent,
  type PiiMode,
} from "../types";

export type FormMode = "create" | "edit";

type AgentFormSheetProps = {
  open: boolean;
  mode: FormMode;
  agentId: string | null;
  onClose: () => void;
  onSaved: (agent: Agent) => void;
  onCloseAutoFocus?: (event: Event) => void;
};

export function AgentFormSheet({
  open,
  mode,
  agentId,
  onClose,
  onSaved,
  onCloseAutoFocus,
}: AgentFormSheetProps) {
  const editQuery = useAgentQuery(open && mode === "edit" ? agentId : null);
  // Esc, X e clique fora passam por aqui: o formulário decide se pede confirmação antes de fechar.
  const closeRequestRef = useRef<(() => void) | null>(null);

  // Mantém o último agente carregado para o formulário não sumir durante a animação de saída.
  const [lastAgent, setLastAgent] = useState<Agent | undefined>();
  if (editQuery.data !== undefined && editQuery.data !== lastAgent) setLastAgent(editQuery.data);
  // 404 vence o cache: o agente foi removido por outra pessoa, mesmo que ainda haja dados antigos.
  const notFound = open && editQuery.error instanceof ApiError && editQuery.error.status === 404;
  const editAgent = notFound ? undefined : open ? editQuery.data : lastAgent;

  const title = mode === "create" ? "Novo agente" : "Editar agente";
  const description =
    mode === "create"
      ? "Defina o que o agente faz, com qual modelo e quando ele dispara."
      : "Altere só o que precisar. Os demais campos continuam como estão.";

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        if (closeRequestRef.current) closeRequestRef.current();
        else onClose();
      }}
    >
      <SheetContent
        className="w-full gap-0 sm:max-w-xl"
        onCloseAutoFocus={onCloseAutoFocus}
        onOpenAutoFocus={(event) => {
          // Em tela de toque, focar o primeiro campo abriria o teclado antes de a pessoa ler o formulário.
          if (window.matchMedia("(pointer: coarse)").matches) {
            event.preventDefault();
            if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
          }
        }}
      >
        {mode === "create" || editAgent ? (
          <AgentForm
            // Remonta ao trocar de agente: o estado inicial do formulário vem do agente carregado.
            key={mode === "edit" && editAgent ? editAgent.id : "create"}
            mode={mode}
            agent={mode === "edit" ? editAgent : undefined}
            title={title}
            description={description}
            onClose={onClose}
            onSaved={onSaved}
            closeRequestRef={closeRequestRef}
          />
        ) : (
          <>
            <SheetHeader className="border-b pr-14">
              <SheetTitle className="text-xl">{title}</SheetTitle>
              <SheetDescription>{description}</SheetDescription>
            </SheetHeader>
            <div className="flex-1 px-4 py-5">
              {editQuery.isError ? (
                <Alert variant="destructive">
                  <AlertTitle>Não foi possível abrir o agente para edição</AlertTitle>
                  <AlertDescription>
                    <p>
                      {notFound
                        ? "Agente não encontrado. Ele pode ter sido removido."
                        : editQuery.error.message}
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-3 text-foreground"
                      onClick={onClose}
                    >
                      Fechar
                    </Button>
                  </AlertDescription>
                </Alert>
              ) : (
                <div role="status" aria-busy="true" className="grid gap-4">
                  <span className="sr-only">Carregando agente…</span>
                  <Skeleton className="h-9 w-full" />
                  <Skeleton className="h-24 w-full" />
                </div>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

type AgentFormProps = {
  mode: FormMode;
  agent: Agent | undefined;
  title: string;
  description: string;
  onClose: () => void;
  onSaved: (agent: Agent) => void;
  closeRequestRef: MutableRefObject<(() => void) | null>;
};

const FIELD_ID: Record<FormField, string> = {
  name: "agent-name",
  description: "agent-description",
  instructions: "agent-instructions",
  model: "agent-model",
  temperature: "agent-temperature",
  executionMode: "agent-execution-mode",
  status: "agent-status",
  triggerKind: "agent-trigger-kind",
  endpoint: "agent-endpoint",
  schedule: "agent-schedule",
  targetAgentId: "agent-target-agent",
  githubEvent: "agent-github-event",
  defaultPrompt: "agent-default-prompt",
  allowedTools: "agent-allowed-tools",
  requiresApproval: "agent-requires-approval",
  judge: "agent-guardrail-judge",
  pii: "agent-guardrail-pii",
};

function AgentForm({
  mode,
  agent,
  title,
  description,
  onClose,
  onSaved,
  closeRequestRef,
}: AgentFormProps) {
  const initial = agent ? valuesFromAgent(agent) : emptyFormValues;
  const [original] = useState(initial);
  const [values, setValues] = useState<AgentFormValues>(original);
  const [errors, setErrors] = useState<FormErrors>({});
  const [summary, setSummary] = useState<string[]>([]);
  const [focusRequest, setFocusRequest] = useState<{ field: FormField; count: number } | null>(
    null,
  );
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const discardReturnFocusRef = useRef<HTMLElement | null>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const createAgent = useCreateAgent();
  const updateAgent = useUpdateAgent(agent?.id ?? "");
  const isPending = createAgent.isPending || updateAgent.isPending;
  const isDirty = JSON.stringify(values) !== JSON.stringify(original);

  // Aviso do navegador ao sair da página com alterações não salvas.
  useEffect(() => {
    if (!isDirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isDirty]);

  useEffect(() => {
    if (summary.length > 0) summaryRef.current?.scrollIntoView({ block: "nearest" });
  }, [summary]);

  useEffect(() => {
    if (focusRequest === null) return;
    formRef.current?.querySelector<HTMLElement>(`#${FIELD_ID[focusRequest.field]}`)?.focus();
  }, [focusRequest]);

  function update<K extends FormField>(field: K, value: AgentFormValues[K]) {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => {
      if (current[field] === undefined) return current;
      const { [field]: _removed, ...rest } = current;
      return rest;
    });
  }

  function showErrors(fieldErrors: FormErrors, messages: string[] = []) {
    setErrors(fieldErrors);
    setSummary(messages);
    const first = FIELD_ORDER.find((field) => fieldErrors[field] !== undefined);
    if (first) setFocusRequest((current) => ({ field: first, count: (current?.count ?? 0) + 1 }));
  }

  // O Sheet pergunta ao formulário antes de fechar (Esc, X e clique fora): alterações pedem confirmação.
  useEffect(() => {
    closeRequestRef.current = requestClose;
    return () => {
      closeRequestRef.current = null;
    };
  });

  function requestClose() {
    if (isPending) return;
    if (isDirty) {
      discardReturnFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setConfirmDiscard(true);
    } else {
      onClose();
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (isPending) return;

    const validation = validateForm(values);
    if (Object.keys(validation).length > 0) {
      showErrors(validation);
      return;
    }

    setSummary([]);
    try {
      if (mode === "create") {
        const created = await createAgent.mutateAsync(buildCreatePayload(values));
        toast.success("Agente criado.");
        onSaved(created);
        return;
      }
      if (!agent) return;
      const payload = buildUpdatePayload(values, agent);
      if (Object.keys(payload).length === 0) {
        toast.info("Nenhuma alteração para salvar.");
        onSaved(agent);
        return;
      }
      const saved = await updateAgent.mutateAsync(payload);
      toast.success("Alterações salvas.");
      onSaved(saved);
    } catch (cause) {
      handleSaveError(cause);
    }
  }

  function handleSaveError(cause: unknown) {
    if (!(cause instanceof ApiError)) {
      showErrors({}, ["Não foi possível salvar o agente. Tente novamente."]);
    } else if (cause.status === 409) {
      // Nome já usado por outro agente.
      showErrors({ name: cause.message });
    } else if (cause.status === 400) {
      const { fieldErrors, unmapped } = mapApiValidationErrors(cause.details, values.triggerKind);
      const hasFieldErrors = Object.keys(fieldErrors).length > 0;
      showErrors(
        fieldErrors,
        unmapped.length > 0 || !hasFieldErrors
          ? unmapped.length > 0
            ? unmapped
            : [cause.message]
          : [],
      );
    } else if (cause.status === 404) {
      showErrors({}, [
        "Agente não encontrado. Ele pode ter sido removido; feche o painel e atualize a lista.",
      ]);
    } else {
      showErrors({}, [cause.message]);
    }
  }

  const submitLabel = mode === "create" ? "Criar agente" : "Salvar alterações";

  return (
    <>
      <form
        ref={formRef}
        onSubmit={(event) => void handleSubmit(event)}
        noValidate
        className="flex min-h-0 flex-1 flex-col"
      >
        <SheetHeader className="border-b pr-14">
          <SheetTitle className="text-xl">{title}</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-5">
          <div className="grid gap-5">
            {summary.length > 0 && (
              <Alert ref={summaryRef} variant="destructive" role="alert">
                <AlertTitle>Não foi possível salvar</AlertTitle>
                <AlertDescription>
                  <ul className="list-inside list-disc">
                    {summary.map((message) => (
                      <li key={message}>{message}</li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            )}

            <Field field="name" label="Nome" error={errors.name}>
              {(props) => (
                <Input
                  {...props}
                  value={values.name}
                  onChange={(event) => update("name", event.target.value)}
                  autoComplete="off"
                  disabled={isPending}
                />
              )}
            </Field>

            <Field field="description" label="Descrição" optional error={errors.description}>
              {(props) => (
                <Textarea
                  {...props}
                  value={values.description}
                  onChange={(event) => update("description", event.target.value)}
                  rows={2}
                  disabled={isPending}
                />
              )}
            </Field>

            <Field
              field="instructions"
              label="Instruções"
              hint="O prompt de sistema do agente: o que ele faz e como responde."
              error={errors.instructions}
            >
              {(props) => (
                <Textarea
                  {...props}
                  value={values.instructions}
                  onChange={(event) => update("instructions", event.target.value)}
                  className="min-h-36"
                  disabled={isPending}
                />
              )}
            </Field>

            <Field
              field="model"
              label="Modelo"
              optional
              hint={`Em branco, o agente usa ${DEFAULT_AGENT_MODEL}.`}
              error={errors.model}
            >
              {(props) => (
                <Input
                  {...props}
                  value={values.model}
                  onChange={(event) => update("model", event.target.value)}
                  placeholder={DEFAULT_AGENT_MODEL}
                  autoComplete="off"
                  spellCheck={false}
                  translate="no"
                  className="font-mono text-[0.8125rem]"
                  disabled={isPending}
                />
              )}
            </Field>

            <Field
              field="temperature"
              label="Temperatura"
              hint={`De ${MIN_AGENT_TEMPERATURE.toFixed(1)} a ${MAX_AGENT_TEMPERATURE.toFixed(1)}, em passos de ${AGENT_TEMPERATURE_STEP.toFixed(1)}. Padrão ${DEFAULT_AGENT_TEMPERATURE.toFixed(1)}.`}
              error={errors.temperature}
            >
              {(props) => (
                <TemperatureField
                  value={values.temperature}
                  onChange={(next) => update("temperature", next)}
                  disabled={isPending}
                  inputProps={props}
                />
              )}
            </Field>

            <ChoiceGroup<ExecutionMode>
              field="executionMode"
              legend="Modo de execução"
              hint={EXECUTION_MODE_HINT}
              value={values.executionMode}
              onChange={(value) => update("executionMode", value)}
              disabled={isPending}
              options={[
                { value: "single_shot", label: EXECUTION_MODE_LABEL.single_shot },
                { value: "loop", label: EXECUTION_MODE_LABEL.loop },
              ]}
            />

            <AllowedToolsField
              id={FIELD_ID.allowedTools}
              selected={values.allowedTools}
              onChange={(next) => update("allowedTools", next)}
              disabled={isPending}
              error={errors.allowedTools}
            />

            <div className="grid gap-1.5">
              <div className="flex items-center justify-between gap-4">
                <Label htmlFor={FIELD_ID.requiresApproval}>{REQUIRES_APPROVAL_LABEL}</Label>
                <Switch
                  id={FIELD_ID.requiresApproval}
                  checked={values.requiresApproval}
                  onCheckedChange={(checked) => update("requiresApproval", checked)}
                  disabled={isPending}
                  aria-describedby={`${FIELD_ID.requiresApproval}-hint`}
                />
              </div>
              <p id={`${FIELD_ID.requiresApproval}-hint`} className="text-xs text-muted-foreground">
                {REQUIRES_APPROVAL_HINT}
              </p>
              {values.requiresApproval && approvalNoEffectReason(values) && (
                <p role="note" className="text-xs text-foreground">
                  <span className="font-medium">Sem efeito por enquanto.</span>{" "}
                  {approvalNoEffectReason(values)}
                </p>
              )}
            </div>

            <div className="grid gap-1.5">
              <div className="flex items-center justify-between gap-4">
                <Label htmlFor={FIELD_ID.judge}>{JUDGE_LABEL}</Label>
                <Switch
                  id={FIELD_ID.judge}
                  checked={values.judge}
                  onCheckedChange={(checked) => update("judge", checked)}
                  disabled={isPending}
                  aria-describedby={`${FIELD_ID.judge}-hint`}
                />
              </div>
              <p id={`${FIELD_ID.judge}-hint`} className="text-xs text-muted-foreground">
                {JUDGE_HINT}
              </p>
            </div>

            <ChoiceGroup<PiiMode>
              field="pii"
              legend="Dados pessoais na saída"
              hint={PII_MODE_HINT}
              value={values.pii}
              onChange={(value) => update("pii", value)}
              disabled={isPending}
              options={PII_MODES.map((mode) => ({ value: mode, label: PII_MODE_LABEL[mode] }))}
            />

            <ChoiceGroup<AgentStatus>
              field="status"
              legend="Status"
              value={values.status}
              onChange={(value) => update("status", value)}
              disabled={isPending}
              options={[
                { value: "active", label: "Ativo" },
                { value: "inactive", label: "Inativo" },
              ]}
            />

            <ChoiceGroup<TriggerKind>
              field="triggerKind"
              legend="Trigger"
              value={values.triggerKind}
              onChange={(value) => update("triggerKind", value)}
              disabled={isPending}
              options={[
                { value: "none", label: "Sem trigger" },
                { value: "webhook", label: "Webhook" },
                { value: "cron", label: "Cron" },
                { value: "agent", label: "Agente" },
                { value: "github", label: "GitHub" },
              ]}
            />

            {values.triggerKind === "github" && (
              <ChoiceGroup<GithubEvent>
                field="githubEvent"
                legend="Evento do GitHub"
                value={values.githubEvent}
                onChange={(value) => update("githubEvent", value)}
                disabled={isPending}
                options={GITHUB_EVENTS.map((event) => ({
                  value: event,
                  label: GITHUB_EVENT_LABEL[event],
                }))}
              />
            )}

            {values.triggerKind === "agent" && (
              <Field
                field="targetAgentId"
                label="Agente de destino"
                hint="Roda ao fim de cada run concluído deste agente, recebendo a resposta como entrada."
                error={errors.targetAgentId}
              >
                {(props) => (
                  <TargetAgentField
                    id={props.id}
                    currentAgentId={agent?.id ?? null}
                    value={values.targetAgentId}
                    onChange={(next) => update("targetAgentId", next)}
                    disabled={isPending}
                    error={errors.targetAgentId}
                    describedBy={props["aria-describedby"]}
                  />
                )}
              </Field>
            )}

            {values.triggerKind === "webhook" && (
              <Field field="endpoint" label="Endpoint do webhook" error={errors.endpoint}>
                {(props) => (
                  <Input
                    {...props}
                    value={values.endpoint}
                    onChange={(event) => update("endpoint", event.target.value)}
                    placeholder="https://exemplo.com/webhook"
                    inputMode="url"
                    autoComplete="off"
                    spellCheck={false}
                    translate="no"
                    className="font-mono text-[0.8125rem]"
                    disabled={isPending}
                  />
                )}
              </Field>
            )}

            {values.triggerKind === "cron" && (
              <>
                <Field
                  field="schedule"
                  label="Agendamento (cron)"
                  hint="5 campos: minuto, hora, dia do mês, mês e dia da semana."
                  error={errors.schedule}
                >
                  {(props) => (
                    <Input
                      {...props}
                      value={values.schedule}
                      onChange={(event) => update("schedule", event.target.value)}
                      placeholder="0 9 * * 1-5"
                      autoComplete="off"
                      spellCheck={false}
                      translate="no"
                      className="font-mono text-[0.8125rem]"
                      disabled={isPending}
                    />
                  )}
                </Field>

                <Field
                  field="defaultPrompt"
                  label="Prompt padrão"
                  hint="É a pergunta que o cron envia ao agente a cada disparo. O botão Rodar agente usa este mesmo texto."
                  error={errors.defaultPrompt}
                >
                  {(props) => (
                    <Textarea
                      {...props}
                      value={values.defaultPrompt}
                      onChange={(event) => update("defaultPrompt", event.target.value)}
                      placeholder="Ex.: Resuma as vendas de ontem e liste as 3 maiores."
                      className="min-h-28"
                      disabled={isPending}
                    />
                  )}
                </Field>
              </>
            )}
          </div>
        </div>

        <SheetFooter className="flex-row justify-end border-t">
          <Button type="button" variant="outline" onClick={requestClose} disabled={isPending}>
            Cancelar
          </Button>
          <Button type="submit" disabled={isPending}>
            {isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            {isPending ? "Salvando…" : submitLabel}
          </Button>
        </SheetFooter>
      </form>

      <AlertDialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            const origin = discardReturnFocusRef.current;
            if (origin?.isConnected) {
              event.preventDefault();
              origin.focus();
            }
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Descartar alterações?</AlertDialogTitle>
            <AlertDialogDescription>
              {mode === "create"
                ? "O que você preencheu neste agente será perdido."
                : "As alterações feitas neste agente serão perdidas."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Continuar editando</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirmDiscard(false);
                onClose();
              }}
            >
              Descartar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

type FieldRenderProps = {
  id: string;
  name: string;
  "aria-invalid": boolean;
  "aria-describedby": string | undefined;
};

type FieldProps = {
  field: FormField;
  label: string;
  optional?: boolean;
  hint?: string;
  error: string | undefined;
  children: (props: FieldRenderProps) => ReactNode;
};

/** Rótulo, campo, erro e dica ligados por `aria-describedby` (DESIGN_SYSTEM.md). */
function Field({ field, label, optional, hint, error, children }: FieldProps) {
  const id = FIELD_ID[field];
  const describedBy = [error ? `${id}-error` : null, hint ? `${id}-hint` : null]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>
        {label}
        {optional && <span className="font-normal text-muted-foreground"> (opcional)</span>}
      </Label>
      {children({
        id,
        name: field,
        "aria-invalid": error !== undefined,
        "aria-describedby": describedBy || undefined,
      })}
      {error && (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {error}
        </p>
      )}
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}

type ChoiceGroupProps<T extends string> = {
  field: FormField;
  legend: string;
  value: T;
  onChange: (value: T) => void;
  options: Array<{ value: T; label: string }>;
  disabled: boolean;
  hint?: string;
};

/** Escolha única em botões de rádio com o visual de "pílula" do app. */
function ChoiceGroup<T extends string>({
  field,
  legend,
  value,
  onChange,
  options,
  disabled,
  hint,
}: ChoiceGroupProps<T>) {
  const id = FIELD_ID[field];

  return (
    <div className="grid gap-2">
      <p id={`${id}-label`} className="text-sm leading-none font-medium">
        {legend}
      </p>
      <RadioGroup
        id={id}
        aria-labelledby={`${id}-label`}
        aria-describedby={hint ? `${id}-hint` : undefined}
        value={value}
        onValueChange={(next) => onChange(next as T)}
        disabled={disabled}
        className="flex flex-wrap gap-2"
      >
        {options.map((option) => (
          <Label
            key={option.value}
            htmlFor={`${id}-${option.value}`}
            className={cn(
              "flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-input px-3 font-normal transition-colors hover:bg-accent/60",
              "has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/10",
              "has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50",
            )}
          >
            <RadioGroupItem id={`${id}-${option.value}`} value={option.value} />
            {option.label}
          </Label>
        ))}
      </RadioGroup>
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}
