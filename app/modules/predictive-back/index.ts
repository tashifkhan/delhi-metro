import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

type PredictiveBackModule = {
  setAppHandlesBack(handled: boolean): void;
};

const native =
  Platform.OS === 'android' ? requireOptionalNativeModule<PredictiveBackModule>('PredictiveBack') : null;

/**
 * Tells Android whether the app will use the next back gesture. Pass false at
 * the root of navigation so the system plays the back-to-home preview.
 * Does nothing off Android or before Android 13.
 */
export function setAppHandlesBack(handled: boolean): void {
  native?.setAppHandlesBack(handled);
}
