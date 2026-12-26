/**
 * Material 3 color schemes for Delhi Metro.
 *
 * The accent and surface roles are the real M3 tones for the Metro blue seed,
 * #005FAF, rather than hand-picked values over pure black. The AMOLED setting
 * still turns dark surfaces black when someone wants that.
 *
 * They are written out because generating them ran on every launch.
 * `tests/metro-scheme.test.cjs` generates them with Google's
 * material-color-utilities and checks that these match.
 *
 * Paper names tonal surfaces `elevation.level1..5`, so those carry the M3
 * surface container roles: level1 is surfaceContainerLow, level2
 * surfaceContainer, level3 surfaceContainerHigh, level5 surfaceContainerHighest.
 *
 * Alongside the standard M3 roles each scheme carries app-specific semantic
 * roles (success / warning / interchange). They follow the same
 * `role` + `onRole` + `roleContainer` + `onRoleContainer` shape as M3 proper,
 * so they compose the same way and survive dynamic theming — see
 * `ThemeContext`, which keeps these fixed while accent roles follow the
 * wallpaper. Never hardcode a status color at the call site; use these.
 */

export const lightScheme = {
  primary: '#3c6090',
  onPrimary: '#ffffff',
  primaryContainer: '#d4e3ff',
  onPrimaryContainer: '#224876',
  secondary: '#545f71',
  onSecondary: '#ffffff',
  secondaryContainer: '#d8e3f8',
  onSecondaryContainer: '#3d4758',
  tertiary: '#6e5676',
  onTertiary: '#ffffff',
  tertiaryContainer: '#f7d8ff',
  onTertiaryContainer: '#553f5d',
  error: '#ba1a1a',
  onError: '#ffffff',
  errorContainer: '#ffdad6',
  onErrorContainer: '#93000a',
  background: '#f9f9ff',
  onBackground: '#191c20',
  surface: '#f9f9ff',
  onSurface: '#191c20',
  surfaceVariant: '#e0e2ec',
  onSurfaceVariant: '#43474e',
  outline: '#74777f',
  outlineVariant: '#c3c6cf',
  shadow: '#000000',
  scrim: '#000000',
  inverseSurface: '#2e3035',
  inverseOnSurface: '#f0f0f7',
  inversePrimary: '#a6c8ff',
  elevation: {
    level0: 'transparent',
    level1: '#f3f3fa',
    level2: '#ededf4',
    level3: '#e7e8ee',
    level4: '#e7e8ee',
    level5: '#e1e2e9',
  },
  surfaceDisabled: 'rgba(25, 28, 32, 0.12)',
  onSurfaceDisabled: 'rgba(25, 28, 32, 0.38)',
  backdrop: 'rgba(0, 0, 0, 0.4)',

  // App-specific semantic roles
  success: 'rgb(27, 109, 48)',
  onSuccess: 'rgb(255, 255, 255)',
  successContainer: 'rgb(186, 243, 189)',
  onSuccessContainer: 'rgb(0, 33, 9)',
  warning: 'rgb(123, 88, 0)',
  onWarning: 'rgb(255, 255, 255)',
  warningContainer: 'rgb(255, 232, 190)',
  onWarningContainer: 'rgb(38, 26, 0)',
  interchange: 'rgb(139, 80, 0)',
  onInterchange: 'rgb(255, 255, 255)',
  interchangeContainer: 'rgb(255, 220, 186)',
  onInterchangeContainer: 'rgb(44, 22, 0)',
};

export const darkScheme = {
  primary: '#a6c8ff',
  onPrimary: '#00315e',
  primaryContainer: '#224876',
  onPrimaryContainer: '#d4e3ff',
  secondary: '#bcc7dc',
  onSecondary: '#273141',
  secondaryContainer: '#3d4758',
  onSecondaryContainer: '#d8e3f8',
  tertiary: '#dabde2',
  onTertiary: '#3d2946',
  tertiaryContainer: '#553f5d',
  onTertiaryContainer: '#f7d8ff',
  error: '#ffb4ab',
  onError: '#690005',
  errorContainer: '#93000a',
  onErrorContainer: '#ffdad6',
  background: '#111318',
  onBackground: '#e1e2e9',
  surface: '#111318',
  onSurface: '#e1e2e9',
  surfaceVariant: '#43474e',
  onSurfaceVariant: '#c3c6cf',
  outline: '#8d9199',
  outlineVariant: '#43474e',
  shadow: '#000000',
  scrim: '#000000',
  inverseSurface: '#e1e2e9',
  inverseOnSurface: '#2e3035',
  inversePrimary: '#3c6090',
  elevation: {
    level0: 'transparent',
    level1: '#191c20',
    level2: '#1d2024',
    level3: '#282a2f',
    level4: '#282a2f',
    level5: '#32353a',
  },
  surfaceDisabled: 'rgba(225, 226, 233, 0.12)',
  onSurfaceDisabled: 'rgba(225, 226, 233, 0.38)',
  backdrop: 'rgba(0, 0, 0, 0.4)',

  // App-specific semantic roles
  success: 'rgb(135, 217, 142)',
  onSuccess: 'rgb(0, 57, 15)',
  successContainer: 'rgb(0, 83, 25)',
  onSuccessContainer: 'rgb(163, 246, 169)',
  warning: 'rgb(245, 191, 72)',
  onWarning: 'rgb(64, 45, 0)',
  warningContainer: 'rgb(94, 66, 0)',
  onWarningContainer: 'rgb(255, 222, 161)',
  interchange: 'rgb(255, 184, 106)',
  onInterchange: 'rgb(72, 38, 0)',
  interchangeContainer: 'rgb(102, 55, 0)',
  onInterchangeContainer: 'rgb(255, 220, 186)',
};
