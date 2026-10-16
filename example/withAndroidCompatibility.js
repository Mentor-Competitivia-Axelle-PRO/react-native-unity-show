'use strict';

const { withAppBuildGradle } = require('@expo/config-plugins');

const COMPILE_OPTIONS_MARKER =
  '@generated react-native-unity-show Android 7 compile options';
const DEPENDENCY_MARKER =
  '@generated react-native-unity-show Android 7 desugaring dependency';
const MIN_SDK_MARKER =
  '@generated react-native-unity-show Unity minimum Android SDK';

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

    modConfig.modResults.contents = contents;
    return modConfig;
  });
};
