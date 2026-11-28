/**
 * Device position on the web, through the browser's geolocation API.
 * The native build uses expo-location instead (deviceLocation.ts).
 */

import type { LocationReading } from './deviceLocation';

export type { LocationReading } from './deviceLocation';

/**
 * Watch the position until the returned function is called. `onReading`
 * gets every fix; `onFail` fires once if the browser has no geolocation or
 * the rider says no.
 */
export function watchLocation(
  onReading: (reading: LocationReading) => void,
  onFail: () => void,
): () => void {
  const geo = typeof navigator !== 'undefined' ? navigator.geolocation : undefined;
  if (!geo) {
    onFail();
    return () => {};
  }
  const id = geo.watchPosition(
    (position) =>
      onReading({
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: position.coords.accuracy,
      }),
    onFail,
    { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
  );
  return () => geo.clearWatch(id);
}
