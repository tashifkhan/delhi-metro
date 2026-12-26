import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { LINE_BY_CODE, STATION_BY_CODE } from '../components/map/networkData';
import { useDI } from '../di/DIContext';
import { useMetroNetwork } from '../network';
import type { JourneyScope, MetroNetwork, RouteStrategy } from '../types';
import { queryKeys } from './queryKeys';
import { useCachedQuery, useMetroLinesQuery, useStationsQuery, withFields } from './useDmrcQueries';

/**
 * Queries that have to know which operator a station or line belongs to.
 *
 * The catalogs say, but on a first visit they are still loading when a shared
 * link asks for its station. The app used to guess Delhi, so a Noida link sent
 * requests that failed before the right one. The map ships with every station
 * and line, so its copy answers until the catalogs do.
 *
 * Not exported from `./index`: the map data is 27 KB that Plan doesn't need.
 */

/**
 * Resolve a station code to the network that publishes it.
 *
 * Journeys are keyed and cached by the networks they touch, and the API needs
 * a network hint for codes it cannot resolve, so both come from the catalog
 * rather than from pattern-matching the code.
 */
function useStationNetworkLookup() {
  const { data: stations } = useStationsQuery();

  return useMemo(() => {
    const byCode = new Map<string, MetroNetwork>();
    for (const station of stations ?? []) {
      if (station.network) {
        byCode.set(station.station_code.trim().toUpperCase(), station.network);
      }
    }
    return (code: string): MetroNetwork | undefined => {
      const key = code.trim().toUpperCase();
      return byCode.get(key) ?? LINE_BY_CODE.get(STATION_BY_CODE.get(key)?.lines[0] ?? '')?.network;
    };
  }, [stations]);
}

/**
 * Which network(s) a journey runs on, used for cache keys and for the API's
 * network hint. Derived only from the stations themselves, so planning never
 * depends on a selected network.
 */
function useJourneyNetworks(fromStationCode: string, toStationCode: string) {
  const networkOf = useStationNetworkLookup();

  return useMemo(() => {
    const from = networkOf(fromStationCode);
    const to = networkOf(toStationCode);
    const scope: JourneyScope =
      from && to && from !== to ? 'combined' : (from ?? to ?? 'dmrc');

    return {
      scope,
      // The API detects the network from resolvable codes; this only matters
      // when a code is absent from both catalogs.
      hint: from ?? to ?? 'dmrc',
    };
  }, [fromStationCode, toStationCode, networkOf]);
}

/** Resolve a line code to the network that runs it. */
function useLineNetworkLookup() {
  const { data: lines } = useMetroLinesQuery();

  return useMemo(() => {
    const byCode = new Map<string, MetroNetwork>();
    for (const line of lines ?? []) {
      if (line.network) {
        byCode.set(line.line_code.trim().toUpperCase(), line.network);
      }
    }
    return (code: string): MetroNetwork | undefined => {
      const key = code.trim().toUpperCase();
      return byCode.get(key) ?? LINE_BY_CODE.get(key)?.network;
    };
  }, [lines]);
}

export function useJourneyPlanCachedQuery(
  fromStationCode: string,
  toStationCode: string,
  strategy: RouteStrategy,
  journeyTime?: string,
) {
  const { dmrcService } = useDI();
  const { scope, hint } = useJourneyNetworks(fromStationCode, toStationCode);
  const query = useQuery({
    queryKey: queryKeys.journeyPlanCached(
      scope,
      fromStationCode,
      toStationCode,
      strategy,
      journeyTime,
    ),
    queryFn: (context) =>
      dmrcService.planJourneyWithLocalCache(
        {
          fromStationCode,
          toStationCode,
          strategy,
          journeyTime,
          network: hint,
          scope,
        },
        context.client.getQueryData(context.queryKey),
      ),
    enabled: fromStationCode.length > 1 && toStationCode.length > 1,
    // A stored plan is shown because the network failed, so it stays stale
    // and refetches as soon as a connection is back. A live plan keeps the
    // short window it had before.
    staleTime: (query) => (query.state.data?.fromCache ? 0 : 2 * 60_000),
    // The plan on screen stays while another strategy or time loads. For other
    // stations it would put the old trip's fare under the new trip's name.
    placeholderData: (previous, query) =>
      query?.queryKey[2] === fromStationCode && query.queryKey[3] === toStationCode ? previous : undefined,
  });

  return withFields(query, {
    data: query.data?.data,
    /** Set when this plan was read from storage rather than planned just now. */
    savedAt: query.data?.fromCache ? query.data.savedAt : null,
  });
}

export function useStationsByLineQuery(lineCode: string) {
  const { dmrcService } = useDI();
  const { network: selectedNetwork } = useMetroNetwork();
  const networkOf = useLineNetworkLookup();

  // The line list spans operators, so the line itself decides where its
  // stations are fetched from.
  const network = networkOf(lineCode) ?? selectedNetwork;

  return useCachedQuery({
    queryKey: queryKeys.stationsByLine(network, lineCode),
    load: (shown) => dmrcService.getStationsByLine(lineCode, network, shown),
    enabled: lineCode.trim().length > 0,
    readCache: () => dmrcService.getCachedStationsByLine(lineCode, network),
  });
}

export function useStationDetailQuery(stationCode: string) {
  const { dmrcService } = useDI();
  const { network: selectedNetwork } = useMetroNetwork();
  const networkOf = useStationNetworkLookup();

  // Search spans both operators, so the station's own network decides where
  // its detail is fetched from — not whichever network happens to be selected.
  const network = networkOf(stationCode) ?? selectedNetwork;

  return useCachedQuery({
    queryKey: queryKeys.stationDetail(network, stationCode),
    load: (shown) => dmrcService.getStationDetail(stationCode, network, shown),
    enabled: stationCode.trim().length > 0,
    readCache: () => dmrcService.getCachedStationDetail(stationCode, network),
  });
}
