import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useStackScreenOptions } from './useStackScreenOptions';

import { screens } from './screens';
import type { SavedStackParamList } from './types';

const Stack = createNativeStackNavigator<SavedStackParamList>();

export function SavedStack() {
  const screenOptions = useStackScreenOptions();
  return (
    <Stack.Navigator screenOptions={screenOptions}>
      <Stack.Screen name="Saved" getComponent={screens.SavedScreen} options={{ title: 'Saved' }} />
      <Stack.Screen name="JourneyResults" getComponent={screens.JourneyResultsScreen} options={{ title: '' }} />
      <Stack.Screen
        name="StationDetail"
        getComponent={screens.StationDetailScreen}
        options={({ route }) => ({ title: route.params.stationName })}
      />
    </Stack.Navigator>
  );
}
