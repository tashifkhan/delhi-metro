const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const config = getDefaultConfig(__dirname);

// Paper loads MaterialCommunityIcons with a runtime require, so Metro follows
// it even though nothing in the app names that font. The component below
// draws the same names with Ionicons, which is the only font the app uses.
const paperIcon = path.resolve(__dirname, 'src/icons/paperIcon');

// Only the icons the app draws. See `scripts/subset-icons.cjs`.
const iconFiles = {
  'Fonts/Ionicons.ttf': path.resolve(__dirname, 'assets/icons/Ionicons.ttf'),
  'glyphmaps/Ionicons.json': path.resolve(__dirname, 'assets/icons/Ionicons.json'),
};

config.resolver.resolveRequest = (context, moduleName, platform) => {
  const fromPaper = context.originModulePath.includes(`${path.sep}react-native-paper${path.sep}`);
  if (
    fromPaper &&
    (moduleName === './MaterialCommunityIcon' ||
      moduleName === '../MaterialCommunityIcon' ||
      moduleName.endsWith('/MaterialCommunityIcons') ||
      moduleName.endsWith('/material-design-icons'))
  ) {
    return context.resolveRequest(context, paperIcon, platform);
  }
  const icons = Object.keys(iconFiles).find((name) => moduleName.endsWith(`/react-native-vector-icons/${name}`));
  if (icons) {
    return context.resolveRequest(context, iconFiles[icons], platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
