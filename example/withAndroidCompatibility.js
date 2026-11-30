'use strict';

const { withAppBuildGradle } = require('@expo/config-plugins');

const COMPILE_OPTIONS_MARKER =
  '@generated react-native-unity-show Android 7 compile options';
const DEPENDENCY_MARKER =
  '@generated react-native-unity-show Android 7 desugaring dependency';
const MIN_SDK_MARKER =
  '@generated react-native-unity-show Unity minimum Android SDK';
const UNITY_ABI_MARKER =
  '@generated react-native-unity-show Unity Android ABIs';
const UNITY_LIBRARY_PACKAGING_MARKER =
  '@generated react-native-unity-show compressed Unity native libraries';

module.exports = function withAndroidCompatibility(config) {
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

    if (!contents.includes(UNITY_ABI_MARKER)) {
      contents = contents.replace(
        /defaultConfig\s*\{/,
        (match) =>
          `${match}\n        // ${UNITY_ABI_MARKER}\n        ndk { abiFilters "armeabi-v7a", "arm64-v8a" }`
      );
    }

    if (!contents.includes(UNITY_LIBRARY_PACKAGING_MARKER)) {
      contents = contents.replace(
        /useLegacyPackaging enableLegacyPackaging\.toBoolean\(\)/,
        `// ${UNITY_LIBRARY_PACKAGING_MARKER}\n            useLegacyPackaging true`
      );
    }

    modConfig.modResults.contents = contents;
    return modConfig;
  });
};
