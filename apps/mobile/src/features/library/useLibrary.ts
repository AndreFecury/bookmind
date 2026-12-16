import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { BookSummary } from "@bookmind/shared/schemas";
import { api } from "@/data/api";

const KEY = ["books"];

/** Lista a biblioteca e atualiza a cada 3 s enquanto algum livro ainda está sendo processado. */
export function useBooks() {
  return useQuery({
    queryKey: KEY,
    queryFn: () => api.get<BookSummary[]>("/books"),
    refetchInterval: (q) => (q.state.data?.some((b) => ["pending", "extracting", "embedding"].includes(b.ingestStatus)) ? 3000 : false),
  });
}

export function useImportBook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (file: { uri: string; name: string; mimeType?: string }) => {
      const form = new FormData();
      // React Native aceita { uri, name, type } como parte de arquivo no FormData.
      form.append("file", { uri: file.uri, name: file.name, type: file.mimeType ?? "application/octet-stream" } as unknown as Blob);
      return api.upload<BookSummary>("/books", form);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useReindex() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post(`/books/${id}/reindex`),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useDeleteBook() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del(`/books/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}
