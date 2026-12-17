import { BackHandler, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

type PredictiveBackModule = {
  setIntercept(enabled: boolean, previewNavigation: boolean): void;
  systemBack(): void;
  screenSettled(): void;
};

const native =
  Platform.OS === 'android' ? requireOptionalNativeModule<PredictiveBackModule>('PredictiveBack') : null;

// A press no listener takes ends here. The stock version calls the default
// back through the dispatcher, which would find the app's callback enabled and
// hand the press straight back to JS.
if (native) {
  (BackHandler as { exitApp: () => void }).exitApp = () => native.systemBack();
}

/**
 * Tells Android whether the app takes the next back gesture. With nothing to
 * pop, pass false so the system plays the back-to-home preview. When a pop is
 * possible the gesture shrinks the top screen over a picture of the one below.
 */
export function setCanGoBack(canGoBack: boolean): void {
  native?.setIntercept(canGoBack, canGoBack);
}

/** Call after navigation state changes, once the new route has rendered. */
export function notifyScreenSettled(): void {
  native?.screenSettled();
}
