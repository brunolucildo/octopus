import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { shouldRetry } from "@/features/agents/hooks";
import { getVisualizationState } from "./api";
import { applyEvent, fromState, type SceneAgent } from "./reducer";
import { connectTelemetry } from "./telemetry-socket";
import type { ConnectionStatus, TelemetryEvent, VisualizationAgent } from "./types";

export const visualizationKeys = { state: ["visualization", "state"] as const };

/**
 * Estado da cena: carga base pela API e, por cima, os eventos do WebSocket. A cada (re)conexão a carga base é
 * refeita e os eventos que chegaram enquanto ela estava a caminho são reaplicados sobre o resultado (R16).
 */
export function useVisualization() {
  const query = useQuery<VisualizationAgent[], Error>({
    queryKey: visualizationKeys.state,
    queryFn: ({ signal }) => getVisualizationState(signal),
    retry: shouldRetry,
    refetchOnWindowFocus: false,
  });
  const [agents, setAgents] = useState<SceneAgent[] | null>(null);
  const [connection, setConnection] = useState<ConnectionStatus>("connecting");
  /** Eventos recebidos enquanto uma carga base está a caminho (só nesse intervalo: depois, não crescem). */
  const pending = useRef<TelemetryEvent[]>([]);
  const loading = useRef(true);
  const { data, dataUpdatedAt, refetch } = query;

  useEffect(() => {
    if (data === undefined) return;
    setAgents(pending.current.reduce(applyEvent, fromState(data)));
    pending.current = [];
    loading.current = false;
  }, [data, dataUpdatedAt]);

  useEffect(() => {
    return connectTelemetry({
      onStatus: setConnection,
      onOpen: () => {
        pending.current = [];
        loading.current = true;
        void refetch();
      },
      onEvent: (event) => {
        if (loading.current) pending.current.push(event);
        setAgents((current) => (current === null ? current : applyEvent(current, event)));
      },
    });
  }, [refetch]);

  return { query, agents, connection };
}
