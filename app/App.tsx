import { Platform, View } from 'react-native';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { QueryClientProvider } from '@tanstack/react-query';
import { StatusBar } from 'expo-status-bar';
import { PaperProvider } from 'react-native-paper';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { apiClient } from './src/api/client';
import { queryClient } from './src/api/queryClient';
import { GestureRoot } from './src/components/GestureRoot';
import { DIProvider } from './src/di/DIContext';
import { createServiceContainer } from './src/di/container';
import { ThemeProvider, useAppTheme, useBrowserChrome, useFocusRing, useSettings } from './src/theme';
import { SavedProvider } from './src/saved/SavedContext';
import { OfflinePackProvider } from './src/offline/OfflinePackContext';
import { QuickActionsBridge } from './src/saved/QuickActionsBridge';
import type { RootTabParamList } from './src/navigation/types';
import { RootTabs } from './src/navigation/RootTabs';
import { navigationLinking } from './src/navigation/linking';
import { documentTitle } from './src/seo/documentTitle';
import { MetroNetworkProvider, useMetroNetwork } from './src/network';
import { notifyScreenSettled, setCanGoBack } from './modules/predictive-back';

const container = createServiceContainer(apiClient);
const navigationRef = createNavigationContainerRef<RootTabParamList>();

// With nothing left to pop, Android takes the back gesture and previews the
// return to the home screen. Otherwise the gesture previews the pop and the
// press goes to navigation on release.
let settleFrame = 0;
function syncPredictiveBack() {
  if (!navigationRef.isReady()) return;
  setCanGoBack(navigationRef.canGoBack());
  // The native preview keeps the revealed screen hidden until the new route
  // has rendered, so its header never shows the old title. Two frames covers
  // the commit and the mount.
  cancelAnimationFrame(settleFrame);
  settleFrame = requestAnimationFrame(() => {
    settleFrame = requestAnimationFrame(notifyScreenSettled);
  });
}

function AppNavigation() {
  const { isLoaded } = useMetroNetwork();
  if (!isLoaded) {
    return null;
  }

  return <RootTabs />;
}

/**
 * First-launch setup. The web skips it: a visitor often arrives on a shared
 * route link and should land on it, and the same choices sit in Settings there.
 */
function Onboarding() {
  if (Platform.OS === 'web') return null;
  // Shown once per install, so later launches never load it.
  const { OnboardingScreen } =
    require('./src/screens/OnboardingScreen') as typeof import('./src/screens/OnboardingScreen');
  return <OnboardingScreen />;
}

function AppInner() {
  const { paperTheme, navTheme, isDark } = useAppTheme();
  const { settings, settingsLoaded } = useSettings();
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
        <Onboarding />
      ) : settingsLoaded ? (
        <NavigationContainer
          ref={navigationRef}
          theme={navTheme}
          linking={navigationLinking}
          documentTitle={documentTitle}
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
    <GestureRoot>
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
    </GestureRoot>
  );
}
