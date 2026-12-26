import type { DocumentTitleOptions } from '@react-navigation/native';

import network from '../data/networkMap.json';
import { stationName } from '../utils/format';
import { pageMeta, SITE_URL, type PageParams } from './pageMeta';

const stations = new Map(network.stations.map((station) => [station.code, station]));

let shown: string | null = null;

/**
 * Keeps the tab title and the canonical link on the page being read.
 *
 * Without this React Navigation titles pages from their app bar, which is
 * empty on a station and says "Home" on the front page. The canonical link
 * matters beyond search: Safari shares it instead of the address bar.
 *
 * The first page is left as the Worker sent it. Its names come from the
 * operators, and the map this falls back on spells a few differently.
 */
export const documentTitle: DocumentTitleOptions | undefined = {
  formatter: (_options, route) => {
    if (!route) return document.title;

    const params = (route.params ?? {}) as PageParams & Record<string, string | undefined>;
    const given: Record<string, string | undefined> = {
      [params.stationCode ?? '']: params.stationName,
      [params.fromCode ?? '']: params.fromName,
      [params.toCode ?? '']: params.toName,
    };
    const page = pageMeta(route.name, params, (code) => {
      const station = stations.get(code);
      const name = given[code] ?? station?.name;
      return {
        name: name ? stationName(name) : code,
        lines: (station?.lines ?? []).map((line) => line.replace(/-AS2$/, '')),
      };
    });
    if (page.path === shown) return document.title;

    const first = shown === null;
    shown = page.path;
    const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (first && canonical) return document.title;
    if (canonical) canonical.href = SITE_URL + page.path;
    return page.title;
  },
};
