import { useState } from "react";
import { KeyboardAvoidingView, Platform, StyleSheet, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, radius, hit } from "@bookmind/shared/design-tokens";
import { Text } from "@/design-system/Text";
import { Button } from "@/design-system/Button";
import { ApiError } from "@/data/api";
import { useAuth } from "@/features/auth/useAuth";

const MESSAGES: Record<string, string> = {
  invalid_credentials: "Wrong email or password.",
  email_taken: "This email is already registered.",
  validation: "Check your email and use a password with at least 10 characters.",
};

export default function LoginScreen() {
  const insets = useSafeAreaInsets();
  const signIn = useAuth((s) => s.signIn);
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true); setError(null);
    try { await signIn(email.trim(), password, mode); }
    catch (e) { setError(e instanceof ApiError ? (MESSAGES[e.code] ?? "Something went wrong.") : "No connection. Check your network."); }
    finally { setBusy(false); }
  };

  return (
    <KeyboardAvoidingView style={[styles.root, { paddingTop: insets.top + 48 }]} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Text variant="title">BookMind</Text>
      <Text variant="caption" style={{ marginBottom: 24 }}>Read. Understand. Remember.</Text>
      <View style={{ gap: 12 }}>
        <TextInput style={styles.input} value={email} onChangeText={setEmail} placeholder="Email" placeholderTextColor={colors.textMuted}
          autoCapitalize="none" autoComplete="email" keyboardType="email-address" accessibilityLabel="Email" />
        <TextInput style={styles.input} value={password} onChangeText={setPassword} placeholder="Password (10+ characters)" placeholderTextColor={colors.textMuted}
          secureTextEntry autoComplete={mode === "login" ? "current-password" : "new-password"} accessibilityLabel="Password" />
        {error && <Text style={{ color: colors.danger }} accessibilityLiveRegion="polite">{error}</Text>}
        <Button label={mode === "login" ? "Sign in" : "Create account"} onPress={submit} loading={busy} disabled={!email || !password} />
        <Button label={mode === "login" ? "I need an account" : "I already have an account"} variant="ghost"
          onPress={() => { setMode(mode === "login" ? "register" : "login"); setError(null); }} />
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg, paddingHorizontal: 24 },
  input: { minHeight: hit.min, color: colors.text, backgroundColor: colors.surface2, borderRadius: radius.md, paddingHorizontal: 14, fontSize: 16 },
});
