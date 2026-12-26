import { Suspense, use, useState } from 'react';

import { ErrorState } from '../components/ErrorState';

type Screens = typeof import('./laterScreens');

let loaded: Screens | null = null;
let loading: Promise<Screens | null> | null = null;

/**
 * Downloads every screen except Plan. Resolves to null when the download fails.
 *
 * They share one file on purpose. Expo moves code that two split files both use
 * into a file the page loads up front, and most of these screens share the map,
 * so splitting them further would put the map back in the first download.
 */
function loadScreens(): Promise<Screens | null> {
  loading ??= import('./laterScreens').then(
    (screens) => (loaded = screens),
    () => (loading = null),
  );
  return loading;
}

// A link to any other page needs the rest straight away. From Plan it can wait
// until the browser is idle. It is then ready before the first tap, and the
// service worker keeps it for later visits without a connection.
if (window.location.pathname !== '/') {
  void loadScreens();
} else if (typeof window.requestIdleCallback === 'function') {
  window.requestIdleCallback(() => void loadScreens(), { timeout: 4_000 });
} else {
  // Safari has no requestIdleCallback.
  setTimeout(() => void loadScreens(), 2_000);
}

function later(name: keyof Screens) {
  function Page({ download }: { download: Promise<Screens | null> }) {
    const screens = loaded ?? use(download);
    if (!screens) {
      // Either the connection dropped, or a release replaced the file this page
      // asks for. Reloading fixes both and keeps the address.
      return <ErrorState message="This page didn't load" onRetry={() => window.location.reload()} />;
    }
    const Screen = screens[name];
    return <Screen />;
  }

  function LaterScreen() {
    // Held outside Suspense, so one visit makes one attempt.
    const [download] = useState(loadScreens);
    return (
      <Suspense fallback={null}>
        <Page download={download} />
      </Suspense>
    );
  }

  return () => LaterScreen;
}

export const screens = {
  AboutScreen: later('AboutScreen'),
  AppearanceScreen: later('AppearanceScreen'),
  JourneyResultsScreen: later('JourneyResultsScreen'),
  LineStationsScreen: later('LineStationsScreen'),
  MetroMapScreen: later('MetroMapScreen'),
  NetworkScreen: later('NetworkScreen'),
  NotificationsScreen: later('NotificationsScreen'),
  OfflineDataScreen: later('OfflineDataScreen'),
  SavedScreen: later('SavedScreen'),
  SettingsScreen: later('SettingsScreen'),
  StationDetailScreen: later('StationDetailScreen'),
} satisfies Record<keyof Screens, unknown>;
