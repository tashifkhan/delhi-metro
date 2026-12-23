import { offlineStore } from './offlineStore';
import { fromPack } from '../offline/reader';
import type { PackSelectors } from '../offline/bundle';
import type {
  MetroLine,
  MetroNetwork,
  PassengerNotification,
  PassengerNotificationDetail,
  StationByLineItem,
  StationDetail,
} from '../types';
import type { MapAssetByFormatResponse } from '../types/maps';

/**
 * The catalogs a rider can keep using once the train enters a tunnel.
 *
 * A successful response replaces the stored copy. A failed request returns the
 * stored copy instead of failing the screen. Nothing here expires: an old line
 * list is more useful underground than an error, and the screens say when a
 * copy is the stored one.
 */
export interface Cached<T> {
  data: T;
  /** When the network gave this answer. */
  savedAt: number;
  /** True when the network failed and this is an earlier answer. */
  fromCache: boolean;
}

/**
 * What to show after a refresh failed: the newer of the answer on screen and
 * the one in storage, marked as a saved copy from when it was fetched. The one
 * on screen can be newer when its copy couldn't be written.
 */
export function savedCopy<T>(
  shown: Cached<T> | undefined,
  stored: { data: T; savedAt: number } | null,
): Cached<T> | null {
  const newest = shown && (!stored || shown.savedAt >= stored.savedAt) ? shown : stored;
  return newest && { data: newest.data, savedAt: newest.savedAt, fromCache: true };
}

/**
 * A stored copy is shown immediately and stays stale, so the next focus or
 * reconnect refetches it. A live response keeps the normal five-minute window.
 */
export function catalogStaleTime(query: { state: { data?: { fromCache: boolean } } }): number {
  return query.state.data?.fromCache ? 0 : 5 * 60_000;
}

async function readThrough<T>(
  key: string,
  load: () => Promise<T>,
  shown?: Cached<T>,
  /** Last resort: the same catalog from the downloaded offline pack. */
  pack?: (select: PackSelectors) => T | null,
): Promise<Cached<T>> {
  try {
    const data = await load();
    let savedAt = Date.now();
    try {
      savedAt = await offlineStore.put(key, data);
    } catch {
      // A failed cache write must not turn a good response into an error.
    }
    return { data, savedAt, fromCache: false };
  } catch (error) {
    const stored = await offlineStore.get<T>(key).catch(() => null);
    const copy = savedCopy(shown, stored && { data: stored.payload, savedAt: stored.savedAt });
    if (copy) return copy;
    const packed = pack ? await fromPack(pack).catch(() => null) : null;
    if (packed) {
      return { data: packed.payload, savedAt: packed.savedAt, fromCache: true };
    }
    throw error;
  }
}

function linesKey(network: MetroNetwork): string {
  return `lines:${network}`;
}

function notificationsKey(network: MetroNetwork): string {
  return `notifications:${network}`;
}

function notificationDetailKey(slug: string): string {
  return `notification:${slug}`;
}

function stationsByLineKey(network: MetroNetwork, lineCode: string): string {
  return `line-stations:${network}:${lineCode.trim().toUpperCase()}`;
}

function stationDetailKey(network: MetroNetwork, stationCode: string): string {
  return `station:${network}:${stationCode.trim().toUpperCase()}`;
}

function mapKey(network: MetroNetwork): string {
  return `map:network:${network}`;
}

export const catalogCache = {
  /** The copy already on disk, used to paint a screen before the network answers. */
  readLines: (network: MetroNetwork) => offlineStore.get<MetroLine[]>(linesKey(network)),

  readNotifications: (network: MetroNetwork) =>
    offlineStore.get<PassengerNotification[]>(notificationsKey(network)),

  readNotificationDetail: (slug: string) =>
    offlineStore.get<PassengerNotificationDetail>(notificationDetailKey(slug)),

  readStationsByLine: (network: MetroNetwork, lineCode: string) =>
    offlineStore.get<StationByLineItem[]>(stationsByLineKey(network, lineCode)),

  readStationDetail: (network: MetroNetwork, stationCode: string) =>
    offlineStore.get<StationDetail>(stationDetailKey(network, stationCode)),

  readMap: (network: MetroNetwork) =>
    offlineStore.get<MapAssetByFormatResponse>(mapKey(network)),

  lines: (network: MetroNetwork, load: () => Promise<MetroLine[]>, shown?: Cached<MetroLine[]>) =>
    readThrough(linesKey(network), load, shown, (pack) => pack.lines(network)),

  notifications: (
    network: MetroNetwork,
    load: () => Promise<PassengerNotification[]>,
    shown?: Cached<PassengerNotification[]>,
  ) => readThrough(notificationsKey(network), load, shown, (pack) => pack.notifications(network)),

  notificationDetail: (
    slug: string,
    load: () => Promise<PassengerNotificationDetail>,
    shown?: Cached<PassengerNotificationDetail>,
  ) => readThrough(notificationDetailKey(slug), load, shown, (pack) => pack.notificationDetail(slug)),

  stationsByLine: (
    network: MetroNetwork,
    lineCode: string,
    load: () => Promise<StationByLineItem[]>,
    shown?: Cached<StationByLineItem[]>,
  ) =>
    readThrough(stationsByLineKey(network, lineCode), load, shown, (pack) =>
      pack.stationsByLine(network, lineCode),
    ),

  stationDetail: (
    network: MetroNetwork,
    stationCode: string,
    load: () => Promise<StationDetail>,
    shown?: Cached<StationDetail>,
  ) =>
    readThrough(stationDetailKey(network, stationCode), load, shown, (pack) =>
      pack.stationDetail(network, stationCode),
    ),

  map: (
    network: MetroNetwork,
    load: () => Promise<MapAssetByFormatResponse>,
    shown?: Cached<MapAssetByFormatResponse>,
  ) => readThrough(mapKey(network), load, shown),
};
