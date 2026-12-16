import type { ForwardRefExoticComponent, RefAttributes } from "react";
import { WebView as RNWebView, type WebViewProps } from "react-native-webview";

/**
 * react-native-webview 14 declara `WebView` como FunctionComponent nos tipos, mas em runtime é um
 * forwardRef com `useImperativeHandle` (postMessage, injectJavaScript, reload...). Este wrapper corrige o tipo.
 */
export interface WebViewHandle {
  postMessage(data: string): void;
  injectJavaScript(script: string): void;
  reload(): void;
}

export const WebView = RNWebView as unknown as ForwardRefExoticComponent<WebViewProps & RefAttributes<WebViewHandle>>;
