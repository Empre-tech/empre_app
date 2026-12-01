// Metro de Expo, con un cambio (2026-12-01): los `import … from 'react-native'` de app/ y src/ pasan por
// src/lib/rnShim.tsx, que le pone tope a la letra grande del teléfono en Text y TextInput.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const shim = path.resolve(__dirname, 'src', 'lib', 'rnShim.tsx');
const own = [path.resolve(__dirname, 'app') + path.sep, path.resolve(__dirname, 'src') + path.sep];
const previous = config.resolver.resolveRequest;

config.resolver.resolveRequest = (context, moduleName, platform) => {
  const from = context.originModulePath;
  if (moduleName === 'react-native' && from !== shim && own.some((dir) => from.startsWith(dir))) {
    return { type: 'sourceFile', filePath: shim };
  }
  return (previous ?? context.resolveRequest)(context, moduleName, platform);
};

module.exports = config;
