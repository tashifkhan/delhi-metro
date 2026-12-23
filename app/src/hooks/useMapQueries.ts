import { hashKey, useQuery, useQueryClient, type QueryFunctionContext } from '@tanstack/react-query';
import { useEffect } from 'react';

import { mapService } from '../services/mapService';
import type { Cached } from '../storage/catalogCache';
import type { MapAssetByFormatResponse, MapFamily } from '../types';
import { queryKeys } from './queryKeys';
import { useMetroNetwork } from '../network';
import { withFields } from './useDmrcQueries';

function isCachedMap(
  value: Cached<MapAssetByFormatResponse> | MapAssetByFormatResponse | undefined,
): value is Cached<MapAssetByFormatResponse> {
  return value !== undefined && 'fromCache' in value;
}

export function useMapFamilyPrimaryQuery(family: MapFamily) {
  const { network } = useMetroNetwork();
  const client = useQueryClient();
  const queryKey = queryKeys.mapFamilyPrimary(network, family);
  const key = hashKey(queryKey);

  useEffect(() => {
    if (client.getQueryData(queryKey) !== undefined) return;
    let cancelled = false;
    void mapService.getCachedFamilyPrimaryMaps(family, network).then((stored) => {
      if (cancelled || !stored) return;
      if (client.getQueryData(queryKey) !== undefined) return;
      client.setQueryData(queryKey, stored, { updatedAt: stored.savedAt });
    });
    return () => {
      cancelled = true;
    };
    // The key already covers family and network.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, key]);

  const query = useQuery<Cached<MapAssetByFormatResponse> | MapAssetByFormatResponse>({
    queryKey,
    queryFn: (context: QueryFunctionContext) =>
      mapService.getFamilyPrimaryMaps(
        family,
        network,
        context.client.getQueryData<Cached<MapAssetByFormatResponse>>(context.queryKey),
      ),
    // Only the network map is stored. Other families return the raw response,
    // which has no `fromCache`, so they keep the normal stale window.
    staleTime:
      family === 'network'
        ? (current: { state: { data?: Cached<MapAssetByFormatResponse> | MapAssetByFormatResponse } }) =>
            isCachedMap(current.state.data) && current.state.data.fromCache ? 0 : 5 * 60_000
        : undefined,
  });

  const envelope = query.data;
  const cached = isCachedMap(envelope);

  return withFields(query, {
    data: cached ? envelope.data : envelope,
    isOfflineCopy: cached && envelope.fromCache,
  });
}
