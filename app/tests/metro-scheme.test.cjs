const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const SEED = '#005FAF';

function appSchemes() {
  const exports = {};
  const { outputText } = ts.transpileModule(fs.readFileSync('src/theme/colors.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  });
  vm.runInNewContext(outputText, { exports });
  return exports;
}

/** The scheme Android would build from the seed, under Paper's role names. */
async function generate(isDark) {
  const { Hct, MaterialDynamicColors: roles, SchemeTonalSpot, argbFromHex, hexFromArgb } =
    await import('@material/material-color-utilities');
  const scheme = new SchemeTonalSpot(Hct.fromInt(argbFromHex(SEED)), isDark, 0);
  const get = (role) => hexFromArgb(roles[role].getArgb(scheme));
  const alpha = (hex, value) => {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${value})`;
  };

  const same = [
    'primary', 'onPrimary', 'primaryContainer', 'onPrimaryContainer',
    'secondary', 'onSecondary', 'secondaryContainer', 'onSecondaryContainer',
    'tertiary', 'onTertiary', 'tertiaryContainer', 'onTertiaryContainer',
    'error', 'onError', 'errorContainer', 'onErrorContainer',
    'surface', 'onSurface', 'surfaceVariant', 'onSurfaceVariant',
    'outline', 'outlineVariant', 'shadow', 'scrim',
    'inverseSurface', 'inverseOnSurface', 'inversePrimary',
  ];
  return {
    ...Object.fromEntries(same.map((role) => [role, get(role)])),
    background: get('surface'),
    onBackground: get('onSurface'),
    elevation: {
      level0: 'transparent',
      level1: get('surfaceContainerLow'),
      level2: get('surfaceContainer'),
      level3: get('surfaceContainerHigh'),
      level4: get('surfaceContainerHigh'),
      level5: get('surfaceContainerHighest'),
    },
    surfaceDisabled: alpha(get('onSurface'), 0.12),
    onSurfaceDisabled: alpha(get('onSurface'), 0.38),
    backdrop: alpha(get('scrim'), 0.4),
  };
}

for (const [name, isDark] of [['lightScheme', false], ['darkScheme', true]]) {
  test(`${name} matches what the Metro seed generates`, async () => {
    const written = appSchemes()[name];
    for (const [role, value] of Object.entries(await generate(isDark))) {
      assert.equal(JSON.stringify(written[role]), JSON.stringify(value), role);
    }
  });
}
