/**
 * URL da API. No emulador Android, o host da máquina é 10.0.2.2; no simulador iOS, localhost.
 * Em aparelho físico, defina EXPO_PUBLIC_API_URL com o IP da máquina na rede.
 */
import { Platform } from "react-native";

export const API_URL: string =
  process.env.EXPO_PUBLIC_API_URL ?? (Platform.OS === "android" ? "http://10.0.2.2:3333" : "http://localhost:3333");
