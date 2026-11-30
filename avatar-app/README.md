# Isidore Demo (Android)

Isidore is a Unity avatar for realtime executive communication practice. The React Native app opens an authenticated WebRTC session through `https://isidore-v2v-api.fly.dev/v1/avatar/realtime/calls`, streams the microphone as a WebRTC audio track, and plays the agent's remote audio track immediately. It does not record a WAV, perform frontend speech-to-text, call `/v1/avatar/turn`, or call OpenAI directly.

Server VAD detects learner speech and silence. Realtime data-channel events drive the listening, thinking, and speaking UI states. The backend's `select_avatar_expression` tool is mapped to the Unity scene's enabled `friendly`, `reassuring`, and `persuasive` cues. The backend keeps the OpenAI key server-side.

## Internal test build

1. Set `VOICE_SERVICE_TOKEN` in the environment, or put it in the ignored `.local-voice-service-token` file as `VOICE_SERVICE_TOKEN=...`.
2. Run `npm install`, then `npm run typecheck`. The typecheck script generates the ignored `src/embeddedVoiceService.generated.ts` module.
3. Run `npx expo prebuild --platform android --no-install`, then build `:app:assembleRelease` from `android/` with the Android SDK and Unity OpenJDK installed.
4. Install the release APK, allow microphone access, and speak naturally after the realtime connection becomes ready. The microphone button mutes or unmutes the live audio track; there is no send button.

## Signaling and media

The app creates a complete SDP offer and sends it with the bounded scenario, VAD controls, and `avatar_cues: true` to the company API. The SDP answer is applied to the peer connection. After negotiation, microphone and agent audio plus Realtime events flow directly through WebRTC. Transcript persistence is disabled for this demo session.

## Sharing and security

Embedding `VOICE_SERVICE_TOKEN` is suitable only for an internal test build. The company API treats it as a trusted service credential, and it can be extracted from an APK. A production app should obtain a short-lived, product-authenticated signaling credential instead of shipping this token.

The compiled Unity export is at `../example/unity/android/unityLibrary`. The React Native layer sends user-speaking, thinking, TTS, transcript, and expression cues to `AvatarRoot` while WebRTC handles realtime audio playback.
