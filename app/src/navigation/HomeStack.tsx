import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useStackScreenOptions } from './useStackScreenOptions';

import { HomeScreen } from '../screens/HomeScreen';
import { screens } from './screens';
import type { HomeStackParamList } from './types';

const Stack = createNativeStackNavigator<HomeStackParamList>();

export function HomeStack() {
  const screenOptions = useStackScreenOptions();

  return (
    <Stack.Navigator screenOptions={screenOptions}>
      <Stack.Screen name="Home" component={HomeScreen} options={{ headerShown: false }} />
      <Stack.Screen name="JourneyResults" getComponent={screens.JourneyResultsScreen} options={{ title: '' }} />
      <Stack.Screen
        name="StationDetail"
        getComponent={screens.StationDetailScreen}
        options={({ route }) => ({ title: route.params.stationName })}
      />
      <Stack.Screen name="Settings" getComponent={screens.SettingsScreen} options={{ title: 'Settings' }} />
      <Stack.Screen name="OfflineData" getComponent={screens.OfflineDataScreen} options={{ title: 'Offline data' }} />
      <Stack.Screen
        name="Appearance"
        getComponent={screens.AppearanceScreen}
        options={{ title: 'Appearance' }}
      />
      <Stack.Screen name="About" getComponent={screens.AboutScreen} options={{ title: 'About' }} />
    </Stack.Navigator>
  );
}
