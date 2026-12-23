import {
  hashKey,
  useQuery,
  useQueryClient,
  type QueryKey,
} from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';

import { useDI } from '../di/DIContext';
import type { CachedLines, StationCatalog } from '../services/dmrcService';
import { catalogStaleTime, type Cached } from '../storage/catalogCache';
import type { MetroNetwork, RouteStrategy, StationSearchResult } from '../types';
import { queryKeys } from './queryKeys';
import { useMetroNetwork } from '../network';

const NON_ALPHANUMERIC_REGEX = /[^A-Z0-9]/g;

/**
 * A query result with some fields replaced.
 *
 * React Query notes which fields a screen reads and renders it again only when
 * one of those changes. Spreading the result reads all of them, so screens
 * rendered each time any fetch started or finished. Inheriting from the result
 * leaves each read to the screen.
 */
export function withFields<Q extends object, F extends object>(query: Q, fields: F): Omit<Q, keyof F> & F {
  return Object.create(query, Object.getOwnPropertyDescriptors(fields));
}

/**
 * Run a catalog query and hand screens the payload, not the cache envelope.
 *
 * `isOfflineCopy` is true when the network failed and the payload is an earlier
 * answer, from storage or still in memory. Screens use it to say the copy may
 * be old.
 */
export function useCachedQuery<E extends Cached<unknown>>({
  queryKey,
  enabled,
  readCache,
  load,
}: {
  queryKey: QueryKey;
  enabled?: boolean;
  /** Read the copy already on disk so the screen paints before the network answers. */
  readCache: () => Promise<E | null>;
  /** Loads the catalog. Receives the copy already on screen, if there is one. */
  load: (shown: E | undefined) => Promise<E>;
}) {
  const client = useQueryClient();
  const key = hashKey(queryKey);

  // The disk read is async, and `initialData` is only consulted when a query
  // is first created, which is before this read resolves. Set the data once
  // it arrives, but never over a response that landed in the meantime.
  useEffect(() => {
    if (client.getQueryData(queryKey) !== undefined) return;
    let cancelled = false;
    void readCache().then((stored) => {
      if (cancelled || !stored) return;
      if (client.getQueryData(queryKey) !== undefined) return;
      client.setQueryData<Cached<unknown>>(queryKey, stored, { updatedAt: stored.savedAt });
    });
    return () => {
      cancelled = true;
    };
    // `readCache` closes over the arguments of this render, and the effect
    // re-runs exactly when those arguments change the key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, key]);

  const query = useQuery({
    queryKey,
    enabled,
    queryFn: (context): Promise<E> => load(context.client.getQueryData<E>(context.queryKey)),
    staleTime: catalogStaleTime,
  });
  const answer: E | undefined = query.data;

  return withFields(query, {
    data: answer?.data as E['data'] | undefined,
    isOfflineCopy: answer?.fromCache === true,
    /** When the network gave this answer. `dataUpdatedAt` also moves when a refresh fails. */
    savedAt: answer?.savedAt ?? null,
    answer,
  });
}

function normalizeForFuzzyMatch(value: string): string {
  return value.toUpperCase().replace(NON_ALPHANUMERIC_REGEX, '');
}

function levenshteinDistanceWithinLimit(
  source: string,
  target: string,
  maxDistance: number,
): number | null {
  if (Math.abs(source.length - target.length) > maxDistance) {
    return null;
  }

  const previous = Array.from({ length: target.length + 1 }, (_, index) => index);
  const current = new Array<number>(target.length + 1).fill(0);

  for (let row = 1; row <= source.length; row += 1) {
    current[0] = row;
    let rowMinimum = current[0];

    for (let col = 1; col <= target.length; col += 1) {
      const substitutionCost = source[row - 1] === target[col - 1] ? 0 : 1;
      const insertion = current[col - 1] + 1;
      const deletion = previous[col] + 1;
      const substitution = previous[col - 1] + substitutionCost;

      const value = Math.min(insertion, deletion, substitution);
      current[col] = value;
      rowMinimum = Math.min(rowMinimum, value);
    }

    if (rowMinimum > maxDistance) {
      return null;
    }

    for (let col = 0; col <= target.length; col += 1) {
      previous[col] = current[col];
    }
  }

  return previous[target.length] <= maxDistance ? previous[target.length] : null;
}

function computeSubsequenceScore(query: string, target: string): number | null {
  let searchStart = 0;
  let firstMatchIndex = -1;
  let previousMatchIndex = -1;
  let totalGaps = 0;
  let currentRun = 0;
  let bestRun = 0;

  for (const character of query) {
    const matchIndex = target.indexOf(character, searchStart);
    if (matchIndex < 0) {
      return null;
    }

    if (firstMatchIndex < 0) {
      firstMatchIndex = matchIndex;
    }

    if (previousMatchIndex >= 0) {
      const gap = matchIndex - previousMatchIndex - 1;
      totalGaps += gap;
      currentRun = gap === 0 ? currentRun + 1 : 0;
      bestRun = Math.max(bestRun, currentRun);
    }

    previousMatchIndex = matchIndex;
    searchStart = matchIndex + 1;
  }

  const score = 72 - firstMatchIndex * 0.35 - totalGaps * 0.5 + bestRun * 2;
  return score >= 45 ? score : null;
}

function computeTypoScore(query: string, tokens: readonly string[]): number | null {
  if (query.length < 4) {
    return null;
  }

  const maxDistance = Math.max(1, Math.floor(query.length / 4));

  let bestDistance: number | null = null;

  for (const token of tokens) {
    const distance = levenshteinDistanceWithinLimit(query, token, maxDistance);
    if (distance === null) {
      continue;
    }

    if (bestDistance === null || distance < bestDistance) {
      bestDistance = distance;
      if (bestDistance === 0) {
        break;
      }
    }
  }

  if (bestDistance === null) {
    return null;
  }

  return 58 - bestDistance * 12;
}

/**
 * Score one prepared field against an already-uppercased query.
 *
 * The name, its normalized form and its tokens are computed once per catalog
 * (`indexStations`), so a keystroke only does the comparisons.
 */
function scorePrepared(
  query: string,
  candidate: string,
  normalizedCandidate: string,
  tokens: readonly string[],
): number | null {
  if (candidate === query) {
    return 140;
  }

  if (candidate.startsWith(query)) {
    return 120 - Math.min(20, candidate.length - query.length);
  }

  const includesIndex = candidate.indexOf(query);
  if (includesIndex >= 0) {
    return 95 - Math.min(30, includesIndex);
  }

  const normalizedQuery = normalizeForFuzzyMatch(query);

  if (!normalizedCandidate || !normalizedQuery) {
    return null;
  }

  if (normalizedCandidate === normalizedQuery) {
    return 130;
  }

  if (normalizedCandidate.startsWith(normalizedQuery)) {
    return 112;
  }

  const normalizedIncludesIndex = normalizedCandidate.indexOf(normalizedQuery);
  if (normalizedIncludesIndex >= 0) {
    return 88 - Math.min(28, normalizedIncludesIndex);
  }

  const subsequenceScore = computeSubsequenceScore(normalizedQuery, normalizedCandidate);
  if (subsequenceScore !== null) {
    return subsequenceScore;
  }

  return computeTypoScore(normalizedQuery, tokens);
}

interface IndexedStation {
  station: StationSearchResult;
  name: string;
  code: string;
  nameNormalized: string;
  codeNormalized: string;
  tokens: string[];
}

const indexes = new WeakMap<StationSearchResult[], IndexedStation[]>();

/**
 * Uppercasing and splitting a name is most of the cost of a keystroke, and
 * the catalog does not change while someone is typing. Done once per catalog,
 * however many search fields are open on it.
 */
function indexStations(stations: StationSearchResult[]): IndexedStation[] {
  const known = indexes.get(stations);
  if (known) return known;

  const index = stations.map((station) => {
    const name = station.station_name.toUpperCase();
    const code = station.station_code.toUpperCase();
    return {
      station,
      name,
      code,
      nameNormalized: normalizeForFuzzyMatch(name),
      codeNormalized: normalizeForFuzzyMatch(code),
      tokens: name
        .split(/[^A-Z0-9]+/)
        .map((token) => normalizeForFuzzyMatch(token))
        .filter((token) => token.length > 0),
    };
  });
  indexes.set(stations, index);
  return index;
}

function scoreIndexed(entry: IndexedStation, query: string): number | null {
  const nameScore = scorePrepared(query, entry.name, entry.nameNormalized, entry.tokens);
  const codeScore = scorePrepared(query, entry.code, entry.codeNormalized, entry.tokens);

  if (nameScore === null && codeScore === null) {
    return null;
  }

  return Math.max(nameScore ?? Number.NEGATIVE_INFINITY, codeScore ?? Number.NEGATIVE_INFINITY);
}

function filterStations(index: IndexedStation[], query: string): StationSearchResult[] {
  const normalizedQuery = query.trim().toUpperCase();
  if (!normalizedQuery) {
    return index.map((entry) => entry.station);
  }

  return index
    .map((entry) => ({
      station: entry.station,
      score: scoreIndexed(entry, normalizedQuery),
    }))
    .filter((entry): entry is { station: StationSearchResult; score: number } => entry.score !== null)
    .sort((left, right) => {
      if (right.score !== left.score) {
        return right.score - left.score;
      }

      return left.station.station_name.localeCompare(right.station.station_name);
    })
    .map((entry) => entry.station);
}

const stationsOf = (catalog: StationCatalog) => catalog.stations;

/**
 * Every station on both networks.
 *
 * Station search and journey planning are network-agnostic: a journey can run
 * from a Delhi Metro station to a Noida Metro one, and the API stitches those
 * together through the Sector 52/51 interchange. This query is therefore
 * deliberately independent of the selected network, which only scopes alerts
 * and the map.
 */
export function useStationsQuery() {
  const { dmrcService } = useDI();

  // Seeded with the copies from the last visit, so search works at once and
  // without a connection.
  const cachedStationsQuery = useQuery({
    queryKey: queryKeys.stationsCache(),
    queryFn: () => dmrcService.getCachedStations(),
    staleTime: Infinity,
  });

  return useQuery({
    queryKey: queryKeys.stationsUnified(),
    queryFn: (context) => dmrcService.getAllStationsAcrossNetworks(context.client.getQueryData(context.queryKey)),
    enabled: !cachedStationsQuery.isPending,
    initialData: () =>
      cachedStationsQuery.data ? { stations: cachedStationsQuery.data, live: false } : undefined,
    // A saved copy may be old or missing an operator, so it stays stale and the
    // next screen or reconnect asks again.
    staleTime: (query) => (query.state.data?.live ? 5 * 60_000 : 0),
    select: stationsOf,
  });
}

/**
 * Every line on both networks.
 *
 * Browsing lines is network-agnostic for the same reason search is: the Aqua
 * Line is part of the network a rider actually uses, not a separate app mode.
 */
export function useMetroLinesQuery() {
  const { dmrcService } = useDI();
  const query = useCachedQuery<CachedLines>({
    queryKey: queryKeys.linesUnified(),
    load: (shown) => dmrcService.getAllLinesAcrossNetworks(shown),
    readCache: () => dmrcService.getCachedLines(),
  });
  // Line status needs each operator's age. See `serviceNow`.
  return withFields(query, { parts: query.answer?.parts });
}

/** Notices for one operator. Defaults to the selected network. */
export function useNotificationsQuery(only?: MetroNetwork) {
  const { dmrcService } = useDI();
  const { network: selected } = useMetroNetwork();
  const network = only ?? selected;
  return useCachedQuery({
    queryKey: queryKeys.notifications(network),
    load: (shown) => dmrcService.getNotifications(network, shown),
    readCache: () => dmrcService.getCachedNotifications(network),
  });
}

export function useNotificationDetailQuery(
  pageSlug: string | null,
  enabled: boolean,
) {
  const { dmrcService } = useDI();
  const { network } = useMetroNetwork();

  return useCachedQuery({
    queryKey: queryKeys.notificationDetail(network, pageSlug ?? ''),
    load: (shown) => {
      if (pageSlug === null) {
        throw new Error('Notification detail slug is unavailable');
      }
      return dmrcService.getNotificationDetail(pageSlug, shown);
    },
    enabled: enabled && pageSlug !== null,
    readCache: () =>
      pageSlug === null
        ? Promise.resolve(null)
        : dmrcService.getCachedNotificationDetail(pageSlug),
  });
}

export function useStationSearchQuery(query: string) {
  const normalizedQuery = query.trim();
  const stationsQuery = useStationsQuery();
  const stations = stationsQuery.data;

  const matches = useMemo(
    () => (stations ? filterStations(indexStations(stations), normalizedQuery) : []),
    [stations, normalizedQuery],
  );

  return withFields(stationsQuery, { data: matches });
}

export function useFirstLastTrainQuery(
  fromStationCode: string,
  toStationCode: string,
  strategy: RouteStrategy,
) {
  const { dmrcService } = useDI();
  const { network } = useMetroNetwork();
  return useQuery({
    queryKey: queryKeys.firstLastTrain(network, fromStationCode, toStationCode, strategy),
    queryFn: () =>
      dmrcService.getFirstLastTrain({
        fromStationCode,
        toStationCode,
        strategy,
      }),
    enabled: fromStationCode.length > 1 && toStationCode.length > 1,
  });
}

export function usePopularRoutesQuery(limit = 5) {
  const { dmrcService } = useDI();
  return useQuery({
    queryKey: queryKeys.popularRoutes(limit),
    queryFn: () => dmrcService.getPopularRoutes(limit),
  });
}
