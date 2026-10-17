import * as React from 'react';
import * as Network from 'expo-network';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  UnityShowView,
  addUnityEventListener,
  sendMessage,
  type UnityShowJSONValue,
} from 'react-native-unity-show';
import { RealtimeVoice, type VoiceState } from './RealtimeVoice';
import { UnitySpeech } from './UnitySpeech';
import { EMBEDDED_API_KEY } from './embeddedKey.generated';

const unitySource = { projectId: 'isidore-demo', initialScene: 'Main' };
const OFFLINE_MESSAGE = 'No internet connection. Turn on Wi-Fi or mobile data to talk with Isidore.';

function isOffline(state: Network.NetworkState): boolean {
  return state.isConnected === false || state.isInternetReachable === false;
}

function readableError(message: string): string {
  return /fetch failed|network request failed|unknownhostexception|unable to resolve host|network is unreachable/i.test(message)
    ? 'Connection lost. Check your Wi-Fi or mobile data, then try again.'
    : message;
}

export default function App() {
  const networkState = Network.useNetworkState();
  const offline = isOffline(networkState);
  const [voiceState, setVoiceState] = React.useState<VoiceState>('disconnected');
  const [microphoneOn, setMicrophoneOn] = React.useState(true);
  const [avatarStatus, setAvatarStatus] = React.useState('Loading avatar');
  const [unityReady, setUnityReady] = React.useState(false);
  const [error, setError] = React.useState('');
  const voice = React.useRef<RealtimeVoice | null>(null);
  const connectionGeneration = React.useRef(0);
  const speech = React.useRef<UnitySpeech | null>(null);
  const unityReadyRef = React.useRef(false);
  const pendingAudioChunks = React.useRef(0);
  const synthesisDone = React.useRef(false);
  const turnActive = React.useRef(false);
  const responseStarted = React.useRef(false);
  const thinking = React.useRef(false);

  const sendUnity = React.useCallback((methodName: string, payload: string | object) => {
    if (!unityReadyRef.current && methodName !== 'Ping') {
      return Promise.reject(new Error('Isidore is still loading.'));
    }
    return sendMessage({ gameObject: 'AvatarRoot', methodName, payload: payload as UnityShowJSONValue });
  }, []);

  const setThinking = React.useCallback((enabled: boolean) => {
    if (thinking.current === enabled) return;
    thinking.current = enabled;
    void sendUnity('SetThinking', enabled ? 'true' : 'false').catch(() => {});
  }, [sendUnity]);

  const completeIfSilent = React.useCallback(() => {
    if (synthesisDone.current && pendingAudioChunks.current === 0) {
      turnActive.current = false;
      voice.current?.setAssistantSpeaking(false);
      setVoiceState('ready');
      setThinking(false);
    }
  }, [setThinking]);

  React.useEffect(() => {
    const pipeline = new UnitySpeech(EMBEDDED_API_KEY, {
      onChunk: async (payload) => {
        pendingAudioChunks.current += 1;
        try {
          await sendUnity('QueueAudio', payload);
        } catch (reason) {
          pendingAudioChunks.current -= 1;
          throw reason;
        }
      },
      onFinished: () => {
        synthesisDone.current = true;
        completeIfSilent();
      },
      onError: (message) => setError(readableError(message)),
    });
    speech.current = pipeline;
    const client = new RealtimeVoice({
      onState: (state) => {
        if (state === 'thinking' && (!turnActive.current || responseStarted.current)) return;
        setVoiceState(state);
        if (state === 'thinking') setThinking(true);
        if (state === 'listening' || state === 'disconnected') setThinking(false);
      },
      onTurnStart: () => {
        pipeline.beginTurn();
        turnActive.current = true;
        responseStarted.current = false;
        pendingAudioChunks.current = 0;
        synthesisDone.current = false;
        void sendUnity('OnStopAudio', 'new_turn').catch(() => {});
      },
      onAssistantSegment: (text) => pipeline.enqueue(text),
      onTurnDone: () => pipeline.finish(),
      onInterrupted: () => {
        pipeline.cancel();
        client.setAssistantSpeaking(false);
        turnActive.current = false;
        responseStarted.current = false;
        pendingAudioChunks.current = 0;
        synthesisDone.current = false;
        void sendUnity('OnStopAudio', 'interrupted').catch(() => {});
        setThinking(false);
      },
      onError: (message) => {
        setError(readableError(message));
        client.setAssistantSpeaking(false);
        turnActive.current = false;
        responseStarted.current = false;
        setVoiceState('disconnected');
        setThinking(false);
      },
    });
    voice.current = client;
    const subscriptions = [
      addUnityEventListener('error', (event) => setAvatarStatus(event.message)),
      addUnityEventListener('message', (event) => {
        if (event.name !== 'isidore.event') return;
        const payload = event.payload as { eventType?: string; error?: string; reason?: string } | null;
        switch (payload?.eventType) {
          case 'ready':
          case 'pong':
            unityReadyRef.current = true;
            setUnityReady(true);
            setAvatarStatus('Isidore ready');
            break;
          case 'audioStart':
            if (!turnActive.current || pendingAudioChunks.current === 0) break;
            responseStarted.current = true;
            client.setAssistantSpeaking(true);
            setThinking(false);
            setVoiceState('speaking');
            break;
          case 'audioEnd':
            if (payload.reason === 'stopped_by_host') break;
            if (pendingAudioChunks.current === 0) break;
            pendingAudioChunks.current -= 1;
            completeIfSilent();
            break;
          case 'audioError':
            if (pendingAudioChunks.current === 0) break;
            setError(`Unity audio error: ${payload.error || 'unknown error'}`);
            pendingAudioChunks.current -= 1;
            completeIfSilent();
            break;
        }
      }),
    ];
    return () => {
      client.close();
      pipeline.cancel();
      voice.current = null;
      speech.current = null;
      subscriptions.forEach((subscription) => subscription.remove());
    };
  }, [completeIfSilent, sendUnity, setThinking]);

  const connect = React.useCallback(async () => {
    const generation = connectionGeneration.current;
    setError('');
    try {
      if (isOffline(await Network.getNetworkStateAsync())) {
        if (generation === connectionGeneration.current) setError(OFFLINE_MESSAGE);
        return;
      }
    } catch {
      // If the network state cannot be read, let the connection attempt decide.
    }
    if (generation !== connectionGeneration.current) return;
    try {
      await voice.current?.connect(EMBEDDED_API_KEY);
    } catch {
      // RealtimeVoice reports connection errors through onError.
    }
  }, []);

  React.useEffect(() => {
    if (!unityReady) return;
    if (offline) {
      connectionGeneration.current += 1;
      voice.current?.close();
      setError('');
    } else {
      void connect();
    }
  }, [connect, offline, unityReady]);

  const connected = !offline && voiceState !== 'disconnected' && voiceState !== 'connecting';
  const displayedError = offline ? OFFLINE_MESSAGE : error;

  return (
    <View style={styles.screen}>
      <UnityShowView
        source={unitySource}
        style={styles.unity}
        onReady={() => {
          setAvatarStatus('Connecting to Isidore');
          setTimeout(() => {
            void sendUnity('Ping', 'isidore-demo').catch(() => setAvatarStatus('Avatar bridge unavailable'));
          }, 350);
        }}
        onError={(event) => setAvatarStatus(event.message)}
      />
      <View style={styles.overlay} pointerEvents="box-none">
      <View style={styles.header}>
        <Text style={styles.brand}>ISIDORE DEMO</Text>
        <Text style={styles.subtitle}>Practice speaking with an executive coach.</Text>
      </View>

      <View style={styles.avatarSpace} pointerEvents="box-none">
        {!connected && <View style={styles.avatarBadge}>
          <View style={styles.statusDot} />
          <Text style={styles.avatarBadgeText}>{avatarStatus}</Text>
        </View>}
        {!connected && <View style={styles.preparing}>
          {!displayedError && <ActivityIndicator color="#000000" />}
          <Text style={styles.preparingText}>{displayedError || 'Preparing conversation…'}</Text>
          {!!displayedError && <Pressable onPress={connect} accessibilityRole="button" style={styles.retryButton}>
            <Text style={styles.retryText}>Try again</Text>
          </Pressable>}
        </View>}
        {connected && <>
            <View style={styles.controls}>
              <View style={styles.stateBadge}>
                <View style={styles.stateDot} />
                <Text style={styles.stateText}>{voiceState}</Text>
              </View>
              <Pressable
                style={[styles.micButton, !microphoneOn && styles.micMuted]}
                onPress={() => {
                  voice.current?.setMicrophoneEnabled(!microphoneOn);
                  setMicrophoneOn(!microphoneOn);
                }}
                accessibilityRole="button"
                accessibilityLabel={microphoneOn ? 'Mute microphone' : 'Unmute microphone'}
              >
                <Text style={styles.micText}>{microphoneOn ? 'Mic on' : 'Muted'}</Text>
              </Pressable>
            </View>
            {!!error && <Text style={styles.error}>{error}</Text>}
          </>}
      </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#ffffff' },
  overlay: { flex: 1 },
  header: { paddingHorizontal: 20, paddingTop: 28, paddingBottom: 16, backgroundColor: '#ffffff' },
  brand: { color: '#000000', fontSize: 22, fontWeight: '800', letterSpacing: 2 },
  subtitle: { color: '#000000', fontSize: 13, marginTop: 4 },
  avatarSpace: { flex: 1, minHeight: 220 },
  unity: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  avatarBadge: { position: 'absolute', left: 16, bottom: 20, flexDirection: 'row', alignItems: 'center', backgroundColor: '#ffffff', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 22, maxWidth: '90%' },
  statusDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#1d9a68', marginRight: 8, opacity: 0.45 },
  avatarBadgeText: { color: '#000000', fontSize: 12, fontWeight: '700', flexShrink: 1 },
  controls: { position: 'absolute', left: 16, right: 16, bottom: 20, flexDirection: 'row', alignItems: 'center', gap: 10 },
  stateBadge: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#ffffff', borderRadius: 22, paddingHorizontal: 14, minHeight: 44 },
  stateDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#1d9a68', marginRight: 8 },
  stateText: { color: '#000000', fontSize: 13, fontWeight: '700', textTransform: 'capitalize' },
  preparing: { position: 'absolute', alignSelf: 'center', bottom: 56, alignItems: 'center', gap: 10, padding: 14, backgroundColor: '#ffffff', borderRadius: 14, maxWidth: '90%' },
  preparingText: { color: '#000000', fontSize: 13, textAlign: 'center' },
  retryButton: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 12, backgroundColor: '#000000' },
  retryText: { color: '#ffffff', fontSize: 13, fontWeight: '700' },
  error: { position: 'absolute', bottom: 78, left: 16, right: 16, color: '#ffffff', backgroundColor: '#000000dd', padding: 10, borderRadius: 10, fontSize: 12 },
  micButton: { paddingHorizontal: 16, minHeight: 44, borderRadius: 12, backgroundColor: '#000000', justifyContent: 'center' },
  micMuted: { opacity: 0.55 },
  micText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
});
