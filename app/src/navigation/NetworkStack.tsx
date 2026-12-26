import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useStackScreenOptions } from './useStackScreenOptions';

import { screens } from './screens';
import type { NetworkStackParamList } from './types';

const Stack = createNativeStackNavigator<NetworkStackParamList>();

export function NetworkStack() {
  const screenOptions = useStackScreenOptions();

  return (
    <Stack.Navigator screenOptions={screenOptions}>
      <Stack.Screen name="Network" getComponent={screens.NetworkScreen} options={{ title: 'Network' }} />
      <Stack.Screen
        name="LineStations"
        getComponent={screens.LineStationsScreen}
        options={({ route }) => ({ title: route.params.lineName })}
      />
      <Stack.Screen
        name="StationDetail"
        getComponent={screens.StationDetailScreen}
        options={({ route }) => ({ title: route.params.stationName })}
      />
    </Stack.Navigator>
  );
}
