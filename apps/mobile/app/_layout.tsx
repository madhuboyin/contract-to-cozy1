import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Stack, type ErrorBoundaryProps } from 'expo-router';
import { useStackAnimation } from '../src/ui/motion';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider } from '../src/auth/AuthProvider';
import { HomeProvider } from '../src/home/HomeProvider';
import { record } from '../src/observability/telemetry';
import { nativeMedia } from '../src/media/nativeMedia';
import { PushBridge } from '../src/push/PushBridge';
import { ConnectionProvider } from '../src/state/ConnectionProvider';
import { registerPurge } from '../src/state/purge';
import { useTheme } from '../src/ui/theme';

export default function RootLayout() {
  // Online-first: queries stay in memory only and are dropped on sign-out.
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: { queries: { staleTime: 5 * 60_000, gcTime: 10 * 60_000, retry: 1, refetchOnReconnect: false } },
  }));
  useEffect(() => registerPurge(() => queryClient.clear()), [queryClient]);
  useEffect(() => { record('app_start'); }, []);
  // Files left by an upload the app was closed on, or by the last person signed in. Nothing can still be using them.
  useEffect(() => { nativeMedia.sweep(); return registerPurge(nativeMedia.sweep); }, []);
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <PushBridge />
          <ConnectionProvider>
            <HomeProvider>
              <StatusBar style="auto" />
              <RootStack />
            </HomeProvider>
          </ConnectionProvider>
        </AuthProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

/** Any render error: record it (redacted: name only) and offer a way back instead of a blank screen. */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const theme = useTheme();
  useEffect(() => { record('crash', { reason: error.name }); }, [error]);
  return (
    <View accessibilityRole="alert" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16, backgroundColor: theme.background }}>
      <Text style={{ fontSize: 20, fontWeight: '700', textAlign: 'center', color: theme.text }}>Something went wrong</Text>
      <Text style={{ fontSize: 16, textAlign: 'center', color: theme.text }}>Your conversations are safe. Try again.</Text>
      <Text accessibilityRole="button" onPress={() => void retry()} style={{ fontSize: 17, fontWeight: '600', padding: 12, color: theme.brand }}>Try again</Text>
    </View>
  );
}

function RootStack() {
  // Signing in, unlocking and the first screen replace what is there, so they fade; nothing slides in over an empty screen.
  const animation = useStackAnimation() === 'none' ? 'none' : 'fade';
  const { background } = useTheme();
  // What shows behind every screen. The navigator's own default is white, which flashed in dark mode.
  useEffect(() => { void SystemUI.setBackgroundColorAsync(background).catch(() => undefined); }, [background]);
  return <Stack screenOptions={{ headerShown: false, animation, contentStyle: { backgroundColor: background } }} />;
}
