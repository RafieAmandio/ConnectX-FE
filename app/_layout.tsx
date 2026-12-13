import '@/global.css';

import { ThemeProvider } from '@react-navigation/native';
import { QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import 'react-native-reanimated';

import { AuthProvider } from '@features/auth';
import { PushNotificationTapHandler, PushTokenSync } from '@features/notifications';
import { LinkedInRecoveryModal } from '@features/profile/components/linkedin-recovery-modal';
import { RevenueCatProvider } from '@features/revenuecat';
import { useColorScheme } from '@shared/hooks/use-color-scheme';
import { AppAlertHost } from '@shared/components';
import { LocalizationProvider } from '@shared/localization';
import { createQueryClient } from '@shared/services/api';
import { NavigationThemes } from '@shared/theme';

export const unstable_settings = {
  anchor: '(tabs)',
};

export default function RootLayout() {
  const colorScheme = (useColorScheme() ?? 'dark') as keyof typeof NavigationThemes;
  const [queryClient] = React.useState(() => createQueryClient());

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <KeyboardProvider>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <PushNotificationTapHandler />
          <PushTokenSync />
          <LocalizationProvider>
            <RevenueCatProvider>
              <ThemeProvider value={NavigationThemes[colorScheme]}>
                <Stack>
                  <Stack.Screen name="index" options={{ headerShown: false }} />
                  <Stack.Screen
                    name="(auth)"
                    options={{ headerShown: false, gestureEnabled: false }}
                  />
                  <Stack.Screen
                    name="(tabs)"
                    options={{ headerShown: false, gestureEnabled: false }}
                  />
                  <Stack.Screen
                    name="modal"
                    options={{ presentation: 'modal', title: 'Design Principles' }}
                  />
                  <Stack.Screen name="conversation" options={{ headerShown: false }} />
                  <Stack.Screen name="chat_demo" options={{ headerShown: false }} />
                  <Stack.Screen name="match-analysis" options={{ headerShown: false }} />
                  <Stack.Screen name="notifications" options={{ headerShown: false }} />
                  <Stack.Screen name="profile" options={{ headerShown: false }} />
                </Stack>
                <LinkedInRecoveryModal />
                <StatusBar style="light" />
              </ThemeProvider>
              <AppAlertHost />
            </RevenueCatProvider>
          </LocalizationProvider>
        </AuthProvider>
      </QueryClientProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}
