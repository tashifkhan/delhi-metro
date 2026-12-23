import type * as Screens from './laterScreens';

/**
 * Every screen except Plan, for `getComponent` on a navigator's screens.
 *
 * Each module runs the first time its screen opens, so starting the app doesn't
 * build the map's geometry or load the location and photo modules. On the web
 * the same screens are also a separate download (`screens.web.tsx`).
 */
export const screens: { [K in keyof typeof Screens]: () => (typeof Screens)[K] } = {
  AboutScreen: () => require('../screens/AboutScreen').AboutScreen,
  AppearanceScreen: () => require('../screens/AppearanceScreen').AppearanceScreen,
  JourneyResultsScreen: () => require('../screens/JourneyResultsScreen').JourneyResultsScreen,
  LineStationsScreen: () => require('../screens/LineStationsScreen').LineStationsScreen,
  MetroMapScreen: () => require('../screens/MetroMapScreen').MetroMapScreen,
  NetworkScreen: () => require('../screens/NetworkScreen').NetworkScreen,
  NotificationsScreen: () => require('../screens/NotificationsScreen').NotificationsScreen,
  OfflineDataScreen: () => require('../screens/OfflineDataScreen').OfflineDataScreen,
  SavedScreen: () => require('../screens/SavedScreen').SavedScreen,
  SettingsScreen: () => require('../screens/SettingsScreen').SettingsScreen,
  StationDetailScreen: () => require('../screens/StationDetailScreen').StationDetailScreen,
};
