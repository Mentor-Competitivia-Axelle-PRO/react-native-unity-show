'use strict';

const {
  withAndroidManifest,
  withAppBuildGradle,
  withGradleProperties,
} = require('@expo/config-plugins');

const COMPILE_OPTIONS_MARKER =
  '@generated react-native-unity-show Android 7 compile options';
const DEPENDENCY_MARKER =
  '@generated react-native-unity-show Android 7 desugaring dependency';
const MIN_SDK_MARKER =
  '@generated react-native-unity-show Unity minimum Android SDK';

module.exports = function withAndroidCompatibility(config) {
  config = withGradleProperties(config, (modConfig) => {
    const properties = {
      reactNativeArchitectures: 'armeabi-v7a,arm64-v8a',
      'expo.useLegacyPackaging': 'true',
    };

    for (const [key, value] of Object.entries(properties)) {
      const entry = modConfig.modResults.find(
        (item) => item.type === 'property' && item.key === key
      );
      if (entry) {
        entry.value = value;
      } else {
        modConfig.modResults.push({ type: 'property', key, value });
      }
    }

    return modConfig;
  });

  // Unity is embedded in MainActivity. Its standalone activities must not
  // inherit launcher intent filters from the Unity library manifest.
  config = withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults.manifest;
    manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';
    const application = manifest.application[0];
    application.activity = application.activity || [];

    for (const name of [
      'com.unity3d.player.UnityPlayerActivity',
      'com.unity3d.player.UnityPlayerGameActivity',
    ]) {
      let activity = application.activity.find(
        (entry) => entry.$['android:name'] === name
      );
      if (!activity) {
        activity = { $: { 'android:name': name } };
        application.activity.push(activity);
      }
      activity.$['android:screenOrientation'] = 'portrait';
      activity.$['tools:replace'] = 'android:screenOrientation';
      activity['intent-filter'] = [{ $: { 'tools:node': 'removeAll' } }];
    }

    return modConfig;
  });

  return withAppBuildGradle(config, (modConfig) => {
    let contents = modConfig.modResults.contents;

    if (!contents.includes(COMPILE_OPTIONS_MARKER)) {
      contents = contents.replace(
        /android\s*\{/,
        (match) => `${match}\n    // ${COMPILE_OPTIONS_MARKER}\n    compileOptions {\n        coreLibraryDesugaringEnabled true\n    }`
      );
    }

    if (!contents.includes(DEPENDENCY_MARKER)) {
      contents = contents.replace(
        /dependencies\s*\{/,
        (match) =>
          `${match}\n    // ${DEPENDENCY_MARKER}\n    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.5")`
      );
    }

    if (!contents.includes(MIN_SDK_MARKER)) {
      contents = contents.replace(
        /^(\s*)minSdkVersion rootProject\.ext\.minSdkVersion$/m,
        (_, indentation) =>
          `${indentation}// ${MIN_SDK_MARKER}\n${indentation}minSdkVersion 26`
      );
    }

    modConfig.modResults.contents = contents;
    return modConfig;
  });
};
