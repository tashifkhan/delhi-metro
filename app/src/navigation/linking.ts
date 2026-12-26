// From core, not native: the Cloudflare Worker reads this file too.
import { findFocusedRoute, getStateFromPath } from '@react-navigation/core';
import type { LinkingOptions } from '@react-navigation/native';

import type { RootTabParamList } from './types';

/**
 * Station and line codes are upper case, and the screens compare them with the
 * operators' lists. A link typed in lower case has to match too.
 */
const upper = (code: string) => code.toUpperCase();
const stationDetail = { path: 'station/:stationCode', parse: { stationCode: upper } };
const journeyResults = { path: 'journey/:fromCode/:toCode', parse: { fromCode: upper, toCode: upper } };

/**
 * React Navigation lets a query parameter replace the path's own, so
 * `/station/RCK?stationCode=NDI` opened New Delhi. Here the path wins.
 */
const parsePath: typeof getStateFromPath = (path, options) => {
  const state = getStateFromPath(path, options);
  const pathOnly = getStateFromPath(path.replace(/\?.*$/, ''), options);
  const route = state && findFocusedRoute(state);
  const own = pathOnly && findFocusedRoute(pathOnly)?.params;
  if (route && own) route.params = { ...route.params, ...own };
  return state;
};

/**
 * Client-side routes for the web build. Tab switches, pushed pages, and the
 * search query all land in the URL, so pages are shareable and the browser
 * back button works. Native ignores the https prefixes and behaves as before.
 *
 * Detail paths stay unique per tab (`/station/...` under Plan,
 * `/lines/station/...` under Network) so an incoming URL resolves to exactly
 * one stack. Everything not in the path segments (station names, codes left
 * over, departure time) rides along as query params automatically.
 */
export const navigationLinking: LinkingOptions<RootTabParamList> = {
  prefixes: [
    'https://ncr-metro.tashif.codes',
    'http://localhost:8081',
    'http://localhost:19006',
  ],
  getStateFromPath: parsePath,
  config: {
    screens: {
      HomeTab: {
        path: '',
        screens: {
          Home: '',
          JourneyResults: journeyResults,
          StationDetail: stationDetail,
          Settings: 'settings',
          OfflineData: 'settings/offline',
          Appearance: 'settings/appearance',
          About: 'about',
        },
      },
      MapTab: {
        path: 'map',
        screens: {
          MetroMap: '',
          StationDetail: stationDetail,
        },
      },
      NetworkTab: {
        // Kept at /lines so links shared before the Lines and Search tabs merged still open.
        path: 'lines',
        screens: {
          Network: '',
          LineStations: { path: ':lineCode', parse: { lineCode: upper } },
          StationDetail: stationDetail,
        },
      },
      SavedTab: {
        path: 'saved',
        screens: {
          Saved: '',
          JourneyResults: journeyResults,
          StationDetail: stationDetail,
        },
      },
      AlertsTab: {
        path: 'notifications',
        screens: {
          Notifications: '',
        },
      },
    },
  },
};
