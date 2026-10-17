# Isidore Demo (Android)

Isidore is a Unity avatar that coaches executives on how to speak in board meetings, presentations, negotiations, and difficult conversations. The Android app sends microphone audio to OpenAI Realtime, receives a text response, and produces speech and estimated word timings on the device. It sends each WAV speech chunk with its text and timing marks to Unity's `AvatarRoot.QueueAudio`. Unity plays the audio and animates the face. `AvatarRoot.SetThinking` activates after the user stops speaking and ends when the avatar begins its response.

## Internal test build

1. Put the internal test OpenAI key in the ignored `.local-openai-key.backup` file as `OPENAI_API_KEY=...`.
2. Run `npm install`, then `npm run typecheck` to generate the ignored `src/embeddedKey.generated.ts` module and check the TypeScript.
3. Run `npx expo prebuild --platform android --no-install`, then build `:app:assembleRelease` from `android/` with the Android SDK and Unity OpenJDK installed.
4. Install `android/app/build/outputs/apk/release/app-release.apk`. Open the app, allow microphone access when prompted, then speak.

The app uses OpenAI Realtime for input understanding and response text and the speech API for WAV output. Word timings are estimated locally from the generated WAV duration so audio can play without a transcription request. Up to two speech segments are generated concurrently and queued to Unity in text order. An internet connection and an OpenAI API project with access to those models are required.

## Sharing

This APK is for internal testing. The embedded key can be extracted from an APK. Rotate it before wider distribution and move key handling to a short-lived token service for a public release. No local session server is used in this test build.

The compiled Unity export is at `../example/unity/android/unityLibrary`. A compatibility bridge at `../android/src/main/java/com/azesmwayreactnativeunity/ReactNativeUnityViewManager.java` forwards Unity's existing `ready`, `audioStart`, `audioEnd`, and `audioError` messages into React Native. If the original Unity project is re-exported, retain the `AvatarRoot` methods and the audio payload contract.
