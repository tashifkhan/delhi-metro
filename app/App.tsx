import { Platform, View } from 'react-native';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { QueryClientProvider } from '@tanstack/react-query';
import { StatusBar } from 'expo-status-bar';
import { PaperProvider } from 'react-native-paper';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { apiClient } from './src/api/client';
import { queryClient } from './src/api/queryClient';
import { DIProvider } from './src/di/DIContext';
import { createServiceContainer } from './src/di/container';
import { ThemeProvider, useAppTheme, useFocusRing, useBrowserChrome } from './src/theme';
import { SavedProvider } from './src/saved/SavedContext';
import { OfflinePackProvider } from './src/offline/OfflinePackContext';
import { QuickActionsBridge } from './src/saved/QuickActionsBridge';
import type { RootTabParamList } from './src/navigation/types';
import { RootTabs } from './src/navigation/RootTabs';
import { OnboardingScreen } from './src/screens/OnboardingScreen';
import { navigationLinking } from './src/navigation/linking';
import { MetroNetworkProvider, useMetroNetwork } from './src/network';
import { setAppHandlesBack } from './modules/predictive-back';

const container = createServiceContainer(apiClient);
const navigationRef = createNavigationContainerRef<RootTabParamList>();

// With nothing left to pop, Android takes the back gesture and previews the
// return to the home screen. Otherwise React Native routes it to navigation.
function syncPredictiveBack() {
  if (navigationRef.isReady()) setAppHandlesBack(navigationRef.canGoBack());
}

function AppNavigation() {
  const { isLoaded } = useMetroNetwork();
  if (!isLoaded) {
    return null;
  }

  return <RootTabs />;
}

function AppInner() {
  const { paperTheme, navTheme, isDark, settingsLoaded, settings } = useAppTheme();
  // The web skips setup: a visitor often arrives on a shared route link and
  // should land on it. The same choices sit in Settings there.
  const onboarding = settingsLoaded && !settings.onboarded && Platform.OS !== 'web';

  useFocusRing(paperTheme.colors.primary);
  useBrowserChrome(isDark, paperTheme.colors.background, settingsLoaded);

  return (
    <PaperProvider theme={paperTheme}>
      {/*
        `auto` tracks the system scheme, which is wrong once the user pins a
        theme mode — the bar has to follow the resolved app theme instead.
      */}
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <QuickActionsBridge navigationRef={navigationRef} />
      {onboarding ? (
        <OnboardingScreen />
      ) : settingsLoaded ? (
        <NavigationContainer
          ref={navigationRef}
          theme={navTheme}
          linking={navigationLinking}
          onReady={syncPredictiveBack}
          onStateChange={syncPredictiveBack}
        >
          <AppNavigation />
        </NavigationContainer>
      ) : (
        // Hold on the themed background for the one frame the stored palette
        // takes to read, rather than flashing the default and repainting.
        <View style={{ flex: 1, backgroundColor: paperTheme.colors.background }} />
      )}
    </PaperProvider>
  );
}

export default function App() {
  return (
    <GestureHandlerRootView>
      <SafeAreaProvider>
        <ThemeProvider>
          <MetroNetworkProvider>
            <DIProvider container={container}>
              <QueryClientProvider client={queryClient}>
                <SavedProvider>
                  <OfflinePackProvider>
                    <AppInner />
                  </OfflinePackProvider>
                </SavedProvider>
              </QueryClientProvider>
            </DIProvider>
          </MetroNetworkProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
