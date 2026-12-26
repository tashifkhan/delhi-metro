import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useStackScreenOptions } from './useStackScreenOptions';

import { screens } from './screens';
import type { MapStackParamList } from './types';

const Stack = createNativeStackNavigator<MapStackParamList>();

export function MapStack() {
  const screenOptions = useStackScreenOptions();

  return (
    <Stack.Navigator screenOptions={screenOptions}>
      {/* The map is full-bleed with its own floating search bar, so no app bar. */}
      <Stack.Screen
        name="MetroMap"
        getComponent={screens.MetroMapScreen}
        options={{ title: 'Network Map', headerShown: false }}
      />
      <Stack.Screen
        name="StationDetail"
        getComponent={screens.StationDetailScreen}
        options={({ route }) => ({ title: route.params.stationName })}
      />
    </Stack.Navigator>
  );
}
