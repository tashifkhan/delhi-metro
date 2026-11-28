/**
 * Device position on Android and iOS, through expo-location. Asks for
 * when-in-use permission the first time. The web build uses the browser's
 * geolocation API instead (deviceLocation.web.ts).
 */

import * as Location from 'expo-location';

export interface LocationReading {
  latitude: number;
  longitude: number;
  /** Radius of confidence in metres. Infinity when the platform doesn't say. */
  accuracy: number;
}

/**
 * Watch the position until the returned function is called. `onReading`
 * gets every fix; `onFail` fires once if permission is refused or location
 * services are off.
 */
export function watchLocation(
  onReading: (reading: LocationReading) => void,
  onFail: () => void,
): () => void {
  let stopped = false;
  let subscription: Location.LocationSubscription | null = null;

  (async () => {
    const { granted } = await Location.requestForegroundPermissionsAsync();
    if (stopped) return;
    if (!granted) {
      onFail();
      return;
    }
    const watcher = await Location.watchPositionAsync(
      { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1_000, distanceInterval: 0 },
      (position) =>
        onReading({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy ?? Infinity,
        }),
    );
    // stop() may have run while the watch was starting.
    if (stopped) watcher.remove();
    else subscription = watcher;
  })().catch(() => {
    if (!stopped) onFail();
  });

  return () => {
    stopped = true;
    subscription?.remove();
    subscription = null;
  };
}
