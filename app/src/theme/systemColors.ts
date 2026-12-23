import type { MD3Theme } from 'react-native-paper';

export interface SystemColors {
  light: Partial<MD3Theme['colors']>;
  dark: Partial<MD3Theme['colors']>;
}

/** Only Android takes colours from the wallpaper; see `systemColors.android.ts`. */
export const systemColorsAvailable: boolean = false;

export function useSystemColors(): SystemColors | null {
  return null;
}
