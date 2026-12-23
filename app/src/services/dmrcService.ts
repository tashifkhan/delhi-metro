import type { ApiClient } from '../api/client';
import { catalogCache, savedCopy, type Cached } from '../storage/catalogCache';
import { asSearchResult, toStoredStation } from '../storage/stationCatalog';
import { popularRoutesRepository } from '../storage/popularRoutesRepository';
import { stationSearchCacheRepository } from '../storage/stationSearchCacheRepository';
import type {
  FirstLastTrainResponse,
  JourneyScope,
  MetroLine,
  PassengerNotification,
  PassengerNotificationDetail,
  PlannedJourney,
  RouteStrategy,
  StationByLineItem,
  StationDetail,
  StationSearchResult,
} from '../types';
import { OPERATORS, type MetroNetwork } from '../network';
import { fromPack, planOffline } from '../offline/reader';

const API_V1 = '/api/v1';
const API_V2 = '/api/v2';

export interface JourneyRequest {
  fromStationCode: string;
  toStationCode: string;
  strategy: RouteStrategy;
  journeyTime?: string;
}

export interface PlanJourneyRequest {
  fromStationCode: string;
  toStationCode: string;
  strategy: RouteStrategy;
  journeyTime?: string;
  excludeAirportLine?: boolean;
  /** Pin to one upstream instead of the Sarthi → DMRC fallback chain. */
  source?: 'sarthi' | 'dmrc' | 'nmrc';
  /**
   * Network hint. The API resolves the network from the station codes, so
   * this only decides journeys whose codes it cannot resolve.
   */
  network?: MetroNetwork;
  /** Local-cache scope, which is `combined` for a cross-network journey. */
  scope?: JourneyScope;
}

/** Each operator's lines are fetched on their own, so each has its own age. */
export interface CachedLines extends Cached<MetroLine[]> {
  /** An operator that gave no answer, live or saved, is missing here. */
  parts: Partial<Record<MetroNetwork, Omit<Cached<unknown>, 'data'>>>;
}

/** The operators' lines as one list, as old as its oldest part. */
function mergeLines(answers: [MetroNetwork, Cached<MetroLine[]> | null][]): CachedLines {
  const data: MetroLine[] = [];
  const parts: CachedLines['parts'] = {};
  for (const [network, answer] of answers) {
    if (!answer) continue;
    data.push(...answer.data.map((line) => ({ ...line, network })));
    parts[network] = { savedAt: answer.savedAt, fromCache: answer.fromCache };
  }
  const known = Object.values(parts);
  return {
    data,
    parts,
    savedAt: Math.min(Date.now(), ...known.map((part) => part.savedAt)),
    fromCache: known.some((part) => part.fromCache),
  };
}

export interface StationCatalog {
  stations: StationSearchResult[];
  /** False when any operator couldn't be reached, so its part is a saved copy or missing. */
  live: boolean;
}

/** A stored document, marked as an offline copy. `null` when nothing is stored. */
function asCached<T>(
  document: { payload: T; savedAt: number } | null,
): Cached<T> | null {
  if (!document) return null;
  return { data: document.payload, savedAt: document.savedAt, fromCache: true };
}

export class DmrcService {
  constructor(private readonly apiClient: ApiClient) {}

  private networkPath(network: MetroNetwork): string {
    return `${API_V1}/${network}`;
  }

  /** Every operator's stored lines, merged the same way a live fetch merges them. */
  async getCachedLines(): Promise<CachedLines | null> {
    const stored = await Promise.all(
      OPERATORS.map(async (network): Promise<[MetroNetwork, Cached<MetroLine[]> | null]> => [
        network,
        asCached(await catalogCache.readLines(network)),
      ]),
    );
    const merged = mergeLines(stored);
    return merged.data.length > 0 ? merged : null;
  }

  getLines(
    network: MetroNetwork = 'dmrc',
    shown?: Cached<MetroLine[]>,
  ): Promise<Cached<MetroLine[]>> {
    return catalogCache.lines(
      network,
      () => this.apiClient.get<MetroLine[]>(`${this.networkPath(network)}/lines`),
      shown,
    );
  }

  /**
   * Every line on both networks, tagged with its operator.
   *
   * Fetched independently so one operator being down still lists the other's
   * lines, matching how station search behaves. A stored copy stands in for
   * whichever operator cannot be reached.
   */
  async getAllLinesAcrossNetworks(shown?: CachedLines): Promise<CachedLines> {
    const results = await Promise.allSettled(
      OPERATORS.map((network) => {
        const part = shown?.parts[network];
        return this.getLines(
          network,
          part && { ...part, data: shown.data.filter((line) => line.network === network) },
        );
      }),
    );

    const merged = mergeLines(
      results.map((result, index) => [OPERATORS[index], result.status === 'fulfilled' ? result.value : null]),
    );
    if (merged.data.length === 0 && results[0].status === 'rejected') {
      throw results[0].reason;
    }
    return merged;
  }

  getCachedNotifications(
    network: MetroNetwork = 'dmrc',
  ): Promise<Cached<PassengerNotification[]> | null> {
    return catalogCache.readNotifications(network).then(asCached);
  }

  getNotifications(
    network: MetroNetwork = 'dmrc',
    shown?: Cached<PassengerNotification[]>,
  ): Promise<Cached<PassengerNotification[]>> {
    return catalogCache.notifications(
      network,
      () =>
        this.apiClient.get<PassengerNotification[]>(
          `${this.networkPath(network)}/notifications`,
        ),
      shown,
    );
  }

  getCachedNotificationDetail(
    pageSlug: string,
  ): Promise<Cached<PassengerNotificationDetail> | null> {
    return catalogCache.readNotificationDetail(pageSlug).then(asCached);
  }

  getNotificationDetail(
    pageSlug: string,
    shown?: Cached<PassengerNotificationDetail>,
  ): Promise<Cached<PassengerNotificationDetail>> {
    return catalogCache.notificationDetail(
      pageSlug,
      () =>
        this.apiClient.get<PassengerNotificationDetail>(
          `${API_V1}/dmrc/notifications/${encodeURIComponent(pageSlug)}`,
        ),
      shown,
    );
  }

  searchStations(
    query: string,
    network: MetroNetwork = 'dmrc',
  ): Promise<StationSearchResult[]> {
    return this.apiClient.get<StationSearchResult[]>(
      `${this.networkPath(network)}/stations/search`,
      {
      query: {
        query,
        filter: 'all',
      },
      },
    );
  }

  /** Every operator's stored stations, merged as a live fetch merges them. Null when none are stored. */
  async getCachedStations(): Promise<StationSearchResult[] | null> {
    const stored = await Promise.all(
      OPERATORS.map(async (network) => {
        const stations = await stationSearchCacheRepository.getStations(network);
        return (stations ?? []).map((station) => ({ ...station, network }));
      }),
    );
    const stations = stored.flat();
    return stations.length > 0 ? stations : null;
  }

  private async getAllStationsAndRefreshCache(
    network: MetroNetwork,
    shown: StationSearchResult[] = [],
  ): Promise<StationCatalog> {
    try {
      const stations = await this.searchStations('', network);
      const stored = stations.map(toStoredStation);
      // A failed write must not turn a good list into an old one.
      await stationSearchCacheRepository.saveStations(stations, network).catch(() => undefined);
      // The stored copy drops the facility lists, which no search screen
      // renders. Returning that shape keeps memory in line with the disk.
      return { stations: stored.map(asSearchResult), live: true };
    } catch (error) {
      // The list in memory was fetched live or read from storage, so only
      // another browser tab could have stored a newer one.
      if (shown.length > 0) return { stations: shown, live: false };
      const cachedStations = await stationSearchCacheRepository.getStations(network).catch(() => null);
      if (cachedStations) return { stations: cachedStations, live: false };
      const packed = await fromPack((pack) => pack.stations(network)).catch(() => null);
      if (packed) return { stations: packed.payload, live: false };
      throw error;
    }
  }

  /**
   * Every station on both networks, tagged with the operator that publishes it.
   *
   * Search is network-agnostic, so the order is fixed rather than following a
   * selected network. The two catalogs are fetched independently, so one
   * operator being down still leaves the other searchable.
   */
  async getAllStationsAcrossNetworks(shown?: StationCatalog): Promise<StationCatalog> {
    const order: MetroNetwork[] = OPERATORS;

    const results = await Promise.allSettled(
      order.map((network) =>
        this.getAllStationsAndRefreshCache(
          network,
          shown?.stations.filter((station) => station.network === network),
        ),
      ),
    );

    const stations: StationSearchResult[] = [];
    for (const [index, result] of results.entries()) {
      if (result.status === 'fulfilled') {
        stations.push(
          ...result.value.stations.map((station) => ({ ...station, network: order[index] })),
        );
      }
    }

    if (stations.length === 0 && results[0].status === 'rejected') {
      throw results[0].reason;
    }
    return { stations, live: results.every((result) => result.status === 'fulfilled' && result.value.live) };
  }

  getFirstLastTrain(request: JourneyRequest): Promise<FirstLastTrainResponse> {
    return this.apiClient.get<FirstLastTrainResponse>(
      `${API_V1}/dmrc/journeys/first-last-train`,
      {
        query: {
          from_station_code: request.fromStationCode,
          to_station_code: request.toStationCode,
          strategy: request.strategy,
        },
      },
    );
  }

  /**
   * Plan one journey via the v2 planner (Sarthi first, DMRC fallback).
   * Station codes may be in either upstream's vocabulary.
   */
  planJourney(request: PlanJourneyRequest): Promise<PlannedJourney> {
    return this.apiClient.get<PlannedJourney>(`${API_V2}/journeys/plan`, {
      query: {
        from_station_code: request.fromStationCode,
        to_station_code: request.toStationCode,
        strategy: request.strategy,
        journey_time: request.journeyTime,
        exclude_airport_line: request.excludeAirportLine ?? false,
        source: request.source,
        network: request.network ?? 'dmrc',
      },
    });
  }

  /**
   * Plan a journey, keeping the last successful plan for this route.
   *
   * A journey time is a "what if I leave later" question, and a stored answer
   * to it would be about a moment that has passed, so those are never stored.
   * Every other plan is, and comes back when the network fails.
   */
  async planJourneyWithLocalCache(
    request: PlanJourneyRequest,
    shown?: Cached<PlannedJourney>,
  ): Promise<Cached<PlannedJourney>> {
    const scope = request.scope ?? request.network ?? 'dmrc';
    try {
      const plan = await this.planJourney(request);
      const savedAt = Date.now();
      if (!request.journeyTime) {
        await popularRoutesRepository
          .savePlannedJourney(request.fromStationCode, request.toStationCode, request.strategy, plan, scope)
          // A failed write must not turn a good plan into an old one.
          .catch(() => undefined);
      }
      return { data: plan, savedAt, fromCache: false };
    } catch (error) {
      const stored = request.journeyTime
        ? null
        : await popularRoutesRepository
            .getPlannedJourney(request.fromStationCode, request.toStationCode, request.strategy, scope)
            .catch(() => null);
      const copy = savedCopy(shown, stored && { data: stored.plan, savedAt: stored.savedAt ?? 0 });
      if (copy) return copy;
      if (request.journeyTime) throw error;

      // Never planned online: work it out from the offline pack, if there is one.
      const offline = await planOffline(
        request.fromStationCode,
        request.toStationCode,
        request.strategy,
      ).catch(() => null);
      if (offline) return { data: offline.plan, savedAt: offline.savedAt, fromCache: true };
      throw error;
    }
  }

  async getPopularRoutes(limit = 5) {
    return popularRoutesRepository.getPopularRoutes(limit);
  }

  getCachedStationsByLine(
    lineCode: string,
    network: MetroNetwork = 'dmrc',
  ): Promise<Cached<StationByLineItem[]> | null> {
    return catalogCache.readStationsByLine(network, lineCode).then(asCached);
  }

  getStationsByLine(
    lineCode: string,
    network: MetroNetwork = 'dmrc',
    shown?: Cached<StationByLineItem[]>,
  ): Promise<Cached<StationByLineItem[]>> {
    return catalogCache.stationsByLine(
      network,
      lineCode,
      () =>
        this.apiClient.get<StationByLineItem[]>(
          `${this.networkPath(network)}/lines/${lineCode}/stations`,
        ),
      shown,
    );
  }

  getCachedStationDetail(
    stationCode: string,
    network: MetroNetwork = 'dmrc',
  ): Promise<Cached<StationDetail> | null> {
    return catalogCache.readStationDetail(network, stationCode).then(asCached);
  }

  getStationDetail(
    stationCode: string,
    network: MetroNetwork = 'dmrc',
    shown?: Cached<StationDetail>,
  ): Promise<Cached<StationDetail>> {
    return catalogCache.stationDetail(
      network,
      stationCode,
      () =>
        this.apiClient.get<StationDetail>(
          `${this.networkPath(network)}/stations/${stationCode}`,
        ),
      shown,
    );
  }
}
