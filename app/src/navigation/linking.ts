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
