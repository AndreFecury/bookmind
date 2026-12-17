import { Alert, FlatList, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import * as DocumentPicker from "expo-document-picker";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { BookSummary } from "@bookmind/shared/schemas";
import { colors, radius, hit } from "@bookmind/shared/design-tokens";
import { Text } from "@/design-system/Text";
import { Button } from "@/design-system/Button";
import { ApiError } from "@/data/api";
import { useAuth } from "@/features/auth/useAuth";
import { useBooks, useDeleteBook, useImportBook, useReindex } from "@/features/library/useLibrary";

function statusLabel(b: BookSummary): { text: string; tone: "muted" | "ok" | "warn" | "bad" } {
  switch (b.ingestStatus) {
    case "pending": return { text: "Waiting to process…", tone: "muted" };
    case "extracting": return { text: "Preparing the book…", tone: "muted" };
    case "ready_to_read": return b.indexingFailed ? { text: "AI indexing failed", tone: "warn" } : { text: "Ready to read", tone: "ok" };
    case "embedding": return { text: `Ready to read · AI index ${Math.round(b.ingestProgress * 100)}%`, tone: "ok" };
    case "ready": return { text: b.percent > 0 ? `${Math.round(b.percent * 100)}% read` : "Ready", tone: "ok" };
    case "failed": return { text: "Couldn't process this file", tone: "bad" };
  }
}

export default function LibraryScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { data, isLoading, isError, refetch, isRefetching } = useBooks();
  const importBook = useImportBook();
  const reindex = useReindex();
  const del = useDeleteBook();
  const signOut = useAuth((s) => s.signOut);

  const pick = async () => {
    const r = await DocumentPicker.getDocumentAsync({
      type: ["application/epub+zip", "text/plain"],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (r.canceled || !r.assets[0]) return;
    const a = r.assets[0];
    importBook.mutate({ uri: a.uri, name: a.name, mimeType: a.mimeType }, {
      // Mostra o motivo real (do servidor ou da rede) em vez de culpar sempre o arquivo.
      onError: (e) => Alert.alert("Couldn't import", e instanceof ApiError ? `${e.message} (${e.status})` : `Could not reach the server: ${e instanceof Error ? e.message : "network error"}`),
    });
  };

  const confirmDelete = (b: BookSummary) =>
    Alert.alert("Delete this book?", "The file, notes and AI index are permanently removed.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => del.mutate(b.id) },
    ]);

  return (
    <View style={[styles.root, { paddingTop: insets.top + 12 }]}>
      <View style={styles.header}>
        <Text variant="title">Library</Text>
        <Button label="Sign out" variant="ghost" onPress={signOut} />
      </View>

      <FlatList
        data={data ?? []}
        keyExtractor={(b) => b.id}
        contentContainerStyle={{ padding: 20, gap: 10, paddingBottom: insets.bottom + 100 }}
        refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => { refetch(); }} tintColor={colors.text} />}
        ListEmptyComponent={
          <View style={styles.empty}>
            {isLoading ? <Text variant="caption">Loading…</Text>
              : isError ? (<><Text>We couldn't load your library.</Text><Button label="Try again" variant="ghost" onPress={() => { refetch(); }} /></>)
              : (<><Text variant="title" style={{ fontSize: 20 }}>No books yet</Text>
                  <Text variant="caption" style={{ textAlign: "center" }}>Import an EPUB or TXT to start reading.</Text></>)}
          </View>
        }
        renderItem={({ item }) => {
          const s = statusLabel(item);
          const readable = ["ready_to_read", "embedding", "ready"].includes(item.ingestStatus);
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${item.title}. ${s.text}`}
              disabled={!readable}
              onPress={() => router.push({ pathname: "/reader/[id]", params: { id: item.id } })}
              onLongPress={() => confirmDelete(item)}
              style={({ pressed }) => [styles.card, pressed && { backgroundColor: colors.surface2 }, !readable && { opacity: 0.7 }]}
            >
              <Text numberOfLines={2}>{item.title}</Text>
              {item.author && <Text variant="caption" numberOfLines={1}>{item.author}</Text>}
              <Text variant="mono" style={{ color: s.tone === "ok" ? colors.success : s.tone === "bad" ? colors.danger : s.tone === "warn" ? colors.warm : colors.textMuted }}>
                {s.text}
              </Text>
              {item.indexingFailed && <Button label="Try indexing again" variant="ghost" onPress={() => reindex.mutate(item.id)} loading={reindex.isPending} />}
            </Pressable>
          );
        }}
      />

      <View style={[styles.fab, { bottom: insets.bottom + 20 }]}>
        <Button label="Import book" onPress={pick} loading={importBook.isPending} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20 },
  card: { backgroundColor: colors.surface, borderRadius: radius.md, padding: 16, gap: 6, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, minHeight: hit.min },
  empty: { alignItems: "center", gap: 10, paddingTop: 80 },
  fab: { position: "absolute", left: 20, right: 20 },
});
