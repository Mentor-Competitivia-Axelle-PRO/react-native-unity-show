const path = require('path');
const fs = require('fs');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '..');
const unityPackageRoot = fs.realpathSync(path.resolve(projectRoot, 'node_modules/react-native-unity-show'));
const config = getDefaultConfig(projectRoot);
const abortControllerRoot = path.dirname(
  require.resolve('abort-controller/package.json', { paths: [projectRoot] })
);
const abortControllerEventTargetShim = require.resolve('event-target-shim', {
  paths: [abortControllerRoot],
});

config.watchFolders = [workspaceRoot, unityPackageRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
];
config.resolver.disableHierarchicalLookup = true;
const defaultResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  // The local npm dependency is a Windows junction to the workspace root.
  // Resolve its source through the active drive path so Metro can see it
  // when Android builds use a temporary short drive mapping.
  if (moduleName === 'react-native-unity-show') {
    return {
      filePath: path.resolve(unityPackageRoot, 'src/index.tsx'),
      type: 'sourceFile',
    };
  }
  // abort-controller 3 calls EventTarget as a function and needs its v5
  // dependency. The app-level v6 EventTarget is an ES class and crashes Hermes.
  if (
    moduleName === 'event-target-shim' &&
    context.originModulePath?.replace(/\\/g, '/').includes('/node_modules/abort-controller/')
  ) {
    return { filePath: abortControllerEventTargetShim, type: 'sourceFile' };
  }
  if (moduleName === 'event-target-shim/index') {
    return {
      filePath: path.resolve(projectRoot, 'node_modules/event-target-shim/index.js'),
      type: 'sourceFile',
    };
  }
  return defaultResolveRequest
    ? defaultResolveRequest(context, moduleName, platform)
    : context.resolveRequest(context, moduleName, platform);
};
config.resolver.blockList = [
  /[\\/]\.android-sdk[\\/].*/,
  /[\\/]example[\\/]android[\\/].*/,
  /[\\/]avatar-app[\\/]android[\\/].*/,
  /[\\/]example[\\/]unity[\\/].*/,
];

module.exports = config;
