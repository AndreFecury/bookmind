import { useEffect } from "react";
import { ActivityIndicator, View } from "react-native";
import { Redirect, Stack, useSegments } from "expo-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { colors } from "@bookmind/shared/design-tokens";
import { useAuth } from "@/features/auth/useAuth";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 15_000 } } });

export default function RootLayout() {
  const status = useAuth((s) => s.status);
  const boot = useAuth((s) => s.boot);
  const segments = useSegments();

  useEffect(() => { boot(); }, [boot]);

  if (status === "loading") {
    return <View style={{ flex: 1, backgroundColor: colors.bg, alignItems: "center", justifyContent: "center" }}><ActivityIndicator color={colors.text} /></View>;
  }

  // Guarda de rota: sem sessão só a tela de login; com sessão, nunca volta para o login.
  const onLogin = segments[0] === "login";
  if (status === "signedOut" && !onLogin) return <Redirect href="/login" />;
  if (status === "signedIn" && onLogin) return <Redirect href="/" />;

  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }} />
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
