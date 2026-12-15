import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createFileSource,
  createTextSource,
  deleteSource,
  listSources,
  searchKnowledge,
} from "./api";

export const ragKeys = {
  sources: ["rag", "sources"] as const,
};

export function useSourcesQuery() {
  return useQuery({
    queryKey: ragKeys.sources,
    queryFn: ({ signal }) => listSources(signal),
  });
}

export function useCreateTextSource() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createTextSource,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ragKeys.sources }),
  });
}

export function useUploadFileSource() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createFileSource,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ragKeys.sources }),
  });
}

export function useDeleteSource() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteSource,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ragKeys.sources }),
  });
}

export function useSearchKnowledge() {
  return useMutation({ mutationFn: searchKnowledge });
}
