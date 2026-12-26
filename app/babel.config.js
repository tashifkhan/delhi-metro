// Paper's Babel plugin points each import at its own file, so only the components
// the app uses are bundled. Its list leaves out the two base themes, and a single
// name it doesn't know pulls in all of Paper.
const { mappings } = require('react-native-paper/lib/mappings.json');
for (const name of ['MD3LightTheme', 'MD3DarkTheme']) {
  mappings[name] ??= { path: 'lib/module/styles/themes', name };
}

module.exports = (api) => {
  const isWeb = api.caller((caller) => caller?.platform === 'web');

  return {
    // The preset adds the worklets plugin itself but can't pass it options, so
    // the web build turns that off and adds its own below.
    presets: [['babel-preset-expo', { web: { worklets: false, reanimated: false } }]],
    plugins: [
      'react-native-paper/babel',
      // Every worklet carries its source as a string for the native UI thread.
      // Browsers never read it, and it was 240 KB of the web bundle.
      isWeb && [
        'react-native-worklets/plugin',
        { omitNativeOnlyData: true, substituteWebPlatformChecks: true },
      ],
    ].filter(Boolean),
  };
};
