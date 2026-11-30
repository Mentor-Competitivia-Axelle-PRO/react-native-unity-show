import * as React from 'react';
import * as Network from 'expo-network';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { UnityShowView, addUnityEventListener, sendMessage, type UnityShowJSONValue } from 'react-native-unity-show';
import { RealtimeVoice, type VoiceState } from './RealtimeVoice';
import { EMBEDDED_VOICE_SERVICE_TOKEN } from './embeddedVoiceService.generated';

const unitySource = { projectId: 'isidore-demo', initialScene: 'Main' };
const API_BASE_URL = 'https://isidore-v2v-api.fly.dev';
const OFFLINE_MESSAGE = 'No internet connection. Turn on Wi-Fi or mobile data to talk with Isidore.';

const UNITY_EXPRESSION: Record<string, string> = {
  cheerful: 'friendly',
  excited: 'persuasive',
  curious: 'friendly',
  thoughtful: 'reassuring',
  emphatic: 'persuasive',
  concerned: 'reassuring',
  skeptical: 'persuasive',
  serious: 'persuasive',
  friendly: 'friendly',
  confident: 'persuasive',
  reassuring: 'reassuring',
};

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
  const [sessionId, setSessionId] = React.useState('');
  const [unityReady, setUnityReady] = React.useState(false);
  const [error, setError] = React.useState('');
  const voice = React.useRef<RealtimeVoice | null>(null);
  const unityReadyRef = React.useRef(false);
  const connectionGeneration = React.useRef(0);
  const thinking = React.useRef(false);

  const sendUnity = React.useCallback((methodName: string, payload: string | object) => {
    if (!unityReadyRef.current && methodName !== 'Ping') return Promise.reject(new Error('Isidore is still loading.'));
    return sendMessage({ gameObject: 'AvatarRoot', methodName, payload: payload as UnityShowJSONValue });
  }, []);

  const setThinking = React.useCallback((enabled: boolean) => {
    if (thinking.current === enabled) return;
    thinking.current = enabled;
    void sendUnity('SetThinking', enabled ? 'true' : 'false').catch(() => {});
  }, [sendUnity]);

  React.useEffect(() => {
    const client = new RealtimeVoice(API_BASE_URL, EMBEDDED_VOICE_SERVICE_TOKEN, {
      onState: (state) => {
        setVoiceState(state);
        if (state === 'thinking') setThinking(true);
        if (state === 'ready' || state === 'listening' || state === 'speaking' || state === 'disconnected') {
          setThinking(false);
        }
      },
      onUserSpeaking: (speaking) => {
        void sendUnity('SetUserSpeaking', speaking ? 'true' : 'false').catch(() => {});
      },
      onAssistantSpeaking: (speaking) => {
        if (!speaking) setThinking(false);
      },
      onAudioSegment: (segment) => sendUnity('QueueAudio', segment),
      onExpression: (expression) => {
        const unityExpression = UNITY_EXPRESSION[expression.toLowerCase()] || 'friendly';
        void sendUnity('PlayGesture', unityExpression).catch(() => {});
      },
      onTranscript: (_transcript) => {
        // The segment payload supplies Unity with its exact synthesis text.
      },
      onSession: setSessionId,
      onInterrupted: () => {
        setThinking(false);
        void sendUnity('OnStopAudio', 'interrupted').catch(() => {});
      },
      onError: (message) => setError(readableError(message)),
    });
    voice.current = client;

    const subscriptions = [
      addUnityEventListener('error', (event) => setAvatarStatus(event.message)),
      addUnityEventListener('message', (event) => {
        if (event.name !== 'isidore.event') return;
        const payload = event.payload as { eventType?: string; reason?: string; error?: string } | null;
        if (payload?.eventType === 'ready' || payload?.eventType === 'pong') {
          unityReadyRef.current = true;
          setUnityReady(true);
          setAvatarStatus('Isidore ready');
        }
        if (payload?.eventType === 'audioEnd' && payload.reason !== 'stopped_by_host') {
          client.onUnityAudioEnd();
        }
        if (payload?.eventType === 'audioError') {
          setError(`Unity audio error: ${payload.error || 'unknown error'}`);
          client.onUnityAudioEnd();
        }
      }),
    ];
    return () => {
      client.close();
      voice.current = null;
      subscriptions.forEach((subscription) => subscription.remove());
    };
  }, [sendUnity, setThinking]);

  const connect = React.useCallback(async () => {
    const generation = ++connectionGeneration.current;
    setError('');
    setSessionId('');
    if (offline || !unityReady) return;
    try {
      await voice.current?.connect();
    } catch {
      // RealtimeVoice reports the actionable connection error through onError.
    }
    if (generation !== connectionGeneration.current) voice.current?.close();
  }, [offline, unityReady]);

  React.useEffect(() => {
    if (!unityReady) return;
    if (offline) {
      connectionGeneration.current += 1;
      voice.current?.close();
      setError('');
      return;
    }
    void connect();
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
          setTimeout(() => void sendUnity('Ping', 'isidore-demo').catch(() => setAvatarStatus('Avatar bridge unavailable')), 350);
        }}
        onError={(event) => setAvatarStatus(event.message)}
      />
      <View style={styles.overlay} pointerEvents="box-none">
        <View style={styles.header}>
          <Text style={styles.brand}>ISIDORE DEMO</Text>
          <Text style={styles.subtitle}>Realtime executive communication practice.</Text>
        </View>
        <View style={styles.avatarSpace} pointerEvents="box-none">
          {!connected && <View style={styles.avatarBadge}><View style={styles.statusDot} /><Text style={styles.avatarBadgeText}>{avatarStatus}</Text></View>}
          {!connected && <View style={styles.preparing}>
            {!displayedError && <ActivityIndicator color="#000000" />}
            <Text style={styles.preparingText}>{displayedError || (voiceState === 'connecting' ? 'Opening realtime voice…' : 'Preparing conversation…')}</Text>
            {!!displayedError && !offline && <Pressable onPress={() => void connect()} accessibilityRole="button" style={styles.retryButton}><Text style={styles.retryText}>Try again</Text></Pressable>}
          </View>}
          {connected && <View style={styles.controls}>
            <View style={styles.stateBadge}><View style={[styles.stateDot, voiceState === 'speaking' && styles.speakingDot]} /><Text style={styles.stateText}>{voiceState}</Text></View>
            <Pressable
              style={[styles.micButton, !microphoneOn && styles.micMuted]}
              onPress={() => {
                const enabled = !microphoneOn;
                voice.current?.setMicrophoneEnabled(enabled);
                setMicrophoneOn(enabled);
              }}
              accessibilityRole="button"
              accessibilityLabel={microphoneOn ? 'Mute microphone' : 'Unmute microphone'}
            >
              <Text style={styles.micText}>{microphoneOn ? 'Mic on' : 'Muted'}</Text>
            </Pressable>
          </View>}
          {!!displayedError && connected && <Text style={styles.error}>{displayedError}</Text>}
        </View>
        <View style={styles.footer}>
          <Text style={styles.footerText}>{connected ? 'Speak naturally. Isidore responds in realtime.' : 'Connecting securely to Isidore…'}</Text>
          {!!sessionId && <Text style={styles.sessionText}>Session {sessionId.slice(0, 8)}</Text>}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f1ede3' },
  unity: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  overlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, justifyContent: 'space-between' },
  header: { paddingTop: 52, paddingHorizontal: 20, alignItems: 'center' },
  brand: { fontSize: 15, fontWeight: '900', letterSpacing: 2.2, color: '#111111' },
  subtitle: { marginTop: 5, fontSize: 12, color: '#555555' },
  avatarSpace: { flex: 1, justifyContent: 'center' },
  avatarBadge: { position: 'absolute', left: 16, bottom: 20, flexDirection: 'row', alignItems: 'center', backgroundColor: '#ffffff', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 22, maxWidth: '90%' },
  statusDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#1d9a68', marginRight: 8, opacity: 0.45 },
  avatarBadgeText: { color: '#000000', fontSize: 12, fontWeight: '700', flexShrink: 1 },
  controls: { position: 'absolute', left: 16, right: 16, bottom: 20, flexDirection: 'row', alignItems: 'center', gap: 10 },
  stateBadge: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#ffffff', borderRadius: 22, paddingHorizontal: 14, minHeight: 44 },
  stateDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#1d9a68', marginRight: 8 },
  speakingDot: { backgroundColor: '#245f4a' },
  stateText: { color: '#000000', fontSize: 13, fontWeight: '700', textTransform: 'capitalize' },
  preparing: { position: 'absolute', alignSelf: 'center', bottom: 56, alignItems: 'center', gap: 10, padding: 14, backgroundColor: '#ffffff', borderRadius: 14, maxWidth: '90%' },
  preparingText: { color: '#000000', fontSize: 13, textAlign: 'center' },
  retryButton: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 12, backgroundColor: '#000000' },
  retryText: { color: '#ffffff', fontSize: 13, fontWeight: '700' },
  error: { position: 'absolute', bottom: 78, left: 16, right: 16, color: '#ffffff', backgroundColor: '#000000dd', padding: 10, borderRadius: 10, fontSize: 12 },
  micButton: { paddingHorizontal: 16, minHeight: 44, borderRadius: 12, backgroundColor: '#000000', justifyContent: 'center' },
  micMuted: { opacity: 0.55 },
  micText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
  footer: { alignItems: 'center', paddingHorizontal: 20, paddingTop: 12, paddingBottom: 16, backgroundColor: '#ffffff' },
  footerText: { color: '#555555', fontSize: 12, textAlign: 'center' },
  sessionText: { marginTop: 4, color: '#8a8a8a', fontSize: 10 },
});
