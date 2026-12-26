import { useState } from 'react';
import { getMaterial3Theme, isDynamicThemeSupported } from '@pchmn/expo-material3-theme';
import type { SystemColors } from './systemColors';

/** Android 12 and later expose the colours Material You takes from the wallpaper. */
export const systemColorsAvailable: boolean = isDynamicThemeSupported;

const readColors = () => getMaterial3Theme('#005FAF');

// Asking an older phone would generate a whole scheme from the fallback colour,
// which nothing shows, on every launch. Support can't change while running.
export const useSystemColors: () => SystemColors | null = systemColorsAvailable
  ? () => useState(readColors)[0]
  : () => null;
