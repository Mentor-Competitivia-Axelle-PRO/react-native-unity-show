'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const exampleRoot = path.resolve(__dirname, '..');
const workspaceRoot = path.resolve(exampleRoot, '..');

function exists(filePath) {
  return Boolean(filePath) && fs.existsSync(filePath);
}

function findUnityAndroidPlayer() {
  const editorRoot = path.join(
    process.env.ProgramFiles || 'C:\\Program Files',
    'Unity',
    'Hub',
    'Editor'
  );

  if (!exists(editorRoot)) {
    return null;
  }

  const versions = fs
    .readdirSync(editorRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((left, right) =>
      right.localeCompare(left, undefined, { numeric: true })
    );

  for (const version of versions) {
    const androidPlayer = path.join(
      editorRoot,
      version,
      'Editor',
      'Data',
      'PlaybackEngines',
      'AndroidPlayer'
    );
    if (
      exists(path.join(androidPlayer, 'SDK', 'platform-tools', 'adb.exe')) &&
      exists(path.join(androidPlayer, 'OpenJDK', 'bin', 'java.exe'))
    ) {
      return androidPlayer;
    }
  }

  return null;
}

function findFirst(candidates, requiredChild) {
  return candidates.find(
    (candidate) => candidate && exists(path.join(candidate, requiredChild))
  );
}

function readNdkVersion(androidPlayer) {
  if (!androidPlayer) {
    return null;
  }

  const sourceProperties = path.join(androidPlayer, 'NDK', 'source.properties');
  if (!exists(sourceProperties)) {
    return null;
  }

  const match = fs
    .readFileSync(sourceProperties, 'utf8')
    .match(/^Pkg\.Revision\s*=\s*(.+)$/m);
  return match?.[1]?.trim() || null;
}

const unityAndroidPlayer = findUnityAndroidPlayer();
const sdkRoot = findFirst(
  [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    path.join(workspaceRoot, '.android-sdk'),
    process.env.LOCALAPPDATA &&
      path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk'),
    unityAndroidPlayer && path.join(unityAndroidPlayer, 'SDK'),
  ],
  path.join('platform-tools', 'adb.exe')
);

if (!sdkRoot) {
  console.error(
    'Android SDK not found. Install Android Build Support in Unity Hub or set ANDROID_HOME.'
  );
  process.exit(1);
}

const javaHome = findFirst(
  [
    process.env.JAVA_HOME,
    unityAndroidPlayer && path.join(unityAndroidPlayer, 'OpenJDK'),
    path.join(
      process.env.ProgramFiles || 'C:\\Program Files',
      'Android',
      'Android Studio',
      'jbr'
    ),
  ],
  path.join('bin', 'java.exe')
);

if (!javaHome) {
  console.error(
    'Java 17 not found. Install Android Build Support in Unity Hub or set JAVA_HOME.'
  );
  process.exit(1);
}

const childEnvironment = { ...process.env };
childEnvironment.ANDROID_HOME = sdkRoot;
childEnvironment.ANDROID_SDK_ROOT = sdkRoot;
childEnvironment.JAVA_HOME = javaHome;

const pathKey =
  Object.keys(childEnvironment).find((key) => key.toLowerCase() === 'path') ||
  'PATH';
childEnvironment[pathKey] = [
  path.join(sdkRoot, 'platform-tools'),
  path.join(javaHome, 'bin'),
  childEnvironment[pathKey] || '',
].join(path.delimiter);

const ndkVersion = readNdkVersion(unityAndroidPlayer);
if (ndkVersion && !childEnvironment.ORG_GRADLE_PROJECT_ndkVersion) {
  childEnvironment.ORG_GRADLE_PROJECT_ndkVersion = ndkVersion;
}

console.log(`Android SDK: ${sdkRoot}`);
console.log(`Java: ${javaHome}`);
if (ndkVersion) {
  console.log(`Android NDK: ${ndkVersion}`);
}

const expoCli = require.resolve('expo/bin/cli', { paths: [exampleRoot] });
const result = spawnSync(
  process.execPath,
  [expoCli, 'run:android', ...process.argv.slice(2)],
  {
    cwd: exampleRoot,
    env: childEnvironment,
    stdio: 'inherit',
  }
);

if (result.error) {
  throw result.error;
}

process.exit(result.status ?? 1);
