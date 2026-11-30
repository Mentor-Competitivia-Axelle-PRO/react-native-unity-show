import {
  mediaDevices,
  RTCPeerConnection,
  RTCSessionDescription,
  type MediaStream,
} from 'react-native-webrtc';
import { setCommunicationSpeaker } from 'react-native-unity-show';

export type AudioSegment = {
  format: 'wav';
  base64: string;
  text: string;
  expression?: string;
  timepoints: Array<{ markName: string; timeSeconds: number; endTimeSeconds: number }>;
};

export type VoiceState = 'disconnected' | 'connecting' | 'ready' | 'listening' | 'thinking' | 'speaking';

type VoiceCallbacks = {
  onState(state: VoiceState): void;
  onUserSpeaking(speaking: boolean): void;
  onAssistantSpeaking(speaking: boolean): void;
  onExpression(expression: string): void;
  onTranscript(text: string): void;
  onAudioSegment(segment: AudioSegment): Promise<void>;
  onSession(sessionId: string): void;
  onInterrupted(): void;
  onError(message: string): void;
};

type FunctionCall = {
  type?: string;
  name?: string;
  call_id?: string;
  arguments?: string;
};

type RealtimeEvent = {
  type?: string;
  delta?: string;
  transcript?: string;
  name?: string;
  call_id?: string;
  arguments?: string;
  item?: FunctionCall;
  response?: { output?: FunctionCall[] };
  error?: { message?: string };
  response_id?: string;
  segment_id?: string;
  index?: number;
  payload?: AudioSegment;
};

function validateSegment(payload: AudioSegment | undefined): payload is AudioSegment {
  if (!payload || payload.format !== 'wav' || !payload.text?.trim() ||
      payload.base64.length > 12_000_000 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(payload.base64 || '') ||
      !Array.isArray(payload.timepoints)) return false;
  // Decode only the WAV header; the full base64 remains untouched for Unity.
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const bytes: number[] = [];
  for (let i = 0; i + 3 < payload.base64.length && bytes.length < 44; i += 4) {
    const n = (alphabet.indexOf(payload.base64[i]) << 18) |
      (alphabet.indexOf(payload.base64[i + 1]) << 12) |
      (alphabet.indexOf(payload.base64[i + 2]) << 6) |
      alphabet.indexOf(payload.base64[i + 3]);
    bytes.push((n >> 16) & 255, (n >> 8) & 255, n & 255);
  }
  const word = (offset: number) => bytes[offset] | (bytes[offset + 1] << 8);
  const long = (offset: number) => (bytes[offset] | (bytes[offset + 1] << 8) |
    (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
  if (bytes.length < 36 || String.fromCharCode(...bytes.slice(0, 4)) !== 'RIFF' ||
      String.fromCharCode(...bytes.slice(8, 12)) !== 'WAVE' ||
      String.fromCharCode(...bytes.slice(12, 16)) !== 'fmt ' ||
      word(20) !== 1 || word(22) !== 1 || word(34) !== 16 || long(24) !== 24000) return false;
  if (String.fromCharCode(...bytes.slice(36, 40)) !== 'data') return false;
  const pcmBytes = long(40);
  const decodedBytes = Math.floor(payload.base64.length * 3 / 4) -
    (payload.base64.endsWith('==') ? 2 : payload.base64.endsWith('=') ? 1 : 0);
  if (!pcmBytes || pcmBytes % 2 !== 0 || decodedBytes < 44 + pcmBytes) return false;
  const duration = pcmBytes / (24000 * 2);
  let previous = 0;
  for (const [index, mark] of payload.timepoints.entries()) {
    if (mark.markName !== `w${index}` || !Number.isFinite(mark.timeSeconds) ||
        !Number.isFinite(mark.endTimeSeconds) || mark.timeSeconds < previous ||
        mark.endTimeSeconds <= mark.timeSeconds || mark.endTimeSeconds > duration + 0.02) return false;
    previous = mark.endTimeSeconds;
  }
  return true;
}

const SCENARIO = {
  title: 'Executive communication coaching',
  scenario_id: 'executive-communication-coaching',
  version: 'draft-1',
  counterpart_role: 'an executive communication coach',
  objective: 'practise clear, confident communication in executive situations',
  context: 'Coach the learner for board meetings, presentations, negotiations, and difficult conversations. Give concise, practical guidance and example wording. Ask one useful follow-up question when appropriate. Do not invent facts.',
} as const;

const CONTROLS = {
  pressure: 'medium',
  pulse: 'balanced',
  vad_threshold: 0.5,
  silence_ms: 700,
} as const;

export class RealtimeVoice {
  private connection: RTCPeerConnection | null = null;
  private microphone: MediaStream | null = null;
  private channel: ReturnType<RTCPeerConnection['createDataChannel']> | null = null;
  private avatarEvents: WebSocket | null = null;
  private request: AbortController | null = null;
  private closed = true;
  private microphoneEnabled = true;
  private assistantSpeaking = false;
  private responseId: string | null = null;
  private nextSegmentIndex = 0;
  private readonly segments = new Map<number, AudioSegment>();
  private segmentDelivery: Promise<void> = Promise.resolve();
  private segmentGeneration = 0;
  private queuedSegments = 0;
  private responseComplete = false;
  private readonly cancelledResponses = new Set<string>();
  private transcript = '';
  private readonly pendingCalls = new Map<string, FunctionCall>();
  private readonly completedCalls = new Set<string>();

  constructor(
    private readonly baseUrl: string,
    private readonly serviceToken: string,
    private readonly callbacks: VoiceCallbacks,
  ) {}

  async connect(): Promise<void> {
    if (!this.closed) return;
    if (!this.serviceToken.trim()) throw new Error('The voice service token is not configured.');
    this.closed = false;
    this.callbacks.onState('connecting');
    const request = new AbortController();
    this.request = request;

    try {
      const microphone = await mediaDevices.getUserMedia({ audio: true, video: false });
      this.assertOpen();
      this.microphone = microphone;
      this.updateMicrophoneTrack();

      const connection = new RTCPeerConnection({ iceServers: [] });
      this.connection = connection;
      const microphoneTrack = microphone.getAudioTracks()[0];
      if (!microphoneTrack) throw new Error('The microphone did not provide an audio track.');
      connection.addTrack(microphoneTrack, microphone);
      connection.addEventListener('track', (event) => {
        // Assistant audio is played once by Unity from paired WAV segments.
        if (event.track) event.track.enabled = false;
        event.streams[0]?.getAudioTracks().forEach((track) => { track.enabled = false; });
      });
      connection.addEventListener('connectionstatechange', () => {
        if (this.closed) return;
        if (connection.connectionState === 'failed') {
          this.callbacks.onError('The realtime voice connection was lost.');
        }
      });

      const channel = connection.createDataChannel('oai-events');
      this.channel = channel;
      channel.addEventListener('open', () => this.callbacks.onState('ready'));
      channel.addEventListener('message', (message) => this.handleEvent(String(message.data)));
      channel.addEventListener('error', () => this.callbacks.onError('The realtime event channel encountered an error.'));

      const offer = await connection.createOffer({ offerToReceiveAudio: true });
      await connection.setLocalDescription(offer);
      await this.waitForIce(connection);
      this.assertOpen();

      const sdp = connection.localDescription?.sdp || offer.sdp;
      if (!sdp) throw new Error('Could not create a WebRTC offer.');
      const response = await fetch(`${this.baseUrl.replace(/\/$/, '')}/v1/avatar/realtime/calls`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.serviceToken.trim()}`,
          'Content-Type': 'application/json',
          Accept: 'application/sdp',
        },
        body: JSON.stringify({
          sdp,
          scenario: SCENARIO,
          controls: CONTROLS,
          save_transcript: false,
          avatar_cues: true,
        }),
        signal: request.signal,
      });
      if (!response.ok) {
        const detail = (await response.text().catch(() => '')).trim();
        throw new Error(detail || `Realtime signaling failed (${response.status}).`);
      }
      const answer = await response.text();
      const sessionId = response.headers.get('x-session-id');
      if (sessionId) this.callbacks.onSession(sessionId);
      const eventsPath = response.headers.get('x-avatar-events');
      if (!eventsPath) throw new Error('The backend did not provide X-Avatar-Events.');
      this.assertOpen();
      await this.openAvatarEvents(eventsPath);
      await connection.setRemoteDescription(new RTCSessionDescription({ type: 'answer', sdp: answer }));
      await setCommunicationSpeaker(true).catch((error) => {
        console.warn('Could not route realtime audio to the speaker:', error);
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not connect to realtime voice.';
      this.close();
      if (message !== 'Session stopped.') this.callbacks.onError(message);
      throw error;
    }
  }

  setMicrophoneEnabled(enabled: boolean): void {
    this.microphoneEnabled = enabled;
    this.updateMicrophoneTrack();
  }

  close(): void {
    const wasOpen = !this.closed;
    this.closed = true;
    this.assistantSpeaking = false;
    this.transcript = '';
    this.pendingCalls.clear();
    this.completedCalls.clear();
    this.request?.abort();
    this.discardSegments();
    this.channel?.close();
    this.avatarEvents?.close();
    this.connection?.close();
    this.microphone?.getTracks().forEach((track) => track.stop());
    void setCommunicationSpeaker(false).catch(() => {});
    this.request = null;
    this.channel = null;
    this.avatarEvents = null;
    this.connection = null;
    this.microphone = null;
    if (wasOpen) this.callbacks.onInterrupted();
    this.callbacks.onState('disconnected');
  }

  private updateMicrophoneTrack(): void {
    this.microphone?.getAudioTracks().forEach((track) => {
      track.enabled = this.microphoneEnabled;
    });
  }

  private handleEvent(raw: string): void {
    let event: RealtimeEvent;
    try { event = JSON.parse(raw) as RealtimeEvent; } catch { return; }
    switch (event.type) {
      case 'input_audio_buffer.speech_started':
        if (this.responseId) this.cancelledResponses.add(this.responseId);
        this.discardSegments();
        this.setAssistantSpeaking(false);
        this.callbacks.onInterrupted();
        this.callbacks.onUserSpeaking(true);
        this.callbacks.onState('listening');
        break;
      case 'input_audio_buffer.speech_stopped':
        this.callbacks.onUserSpeaking(false);
        this.callbacks.onState('thinking');
        break;
      case 'response.created':
        this.transcript = '';
        this.callbacks.onState('thinking');
        break;
      case 'response.output_audio_transcript.delta':
        this.transcript += event.delta || '';
        break;
      case 'response.output_audio.delta':
        break;
      case 'response.output_audio_transcript.done': {
        // Segment text is already paired with its WAV; late transcripts are display only.
        break;
      }
      case 'avatar.audio_segment':
        this.receiveSegment(event);
        break;
      case 'avatar.response.cancelled':
        if (!event.response_id || event.response_id === this.responseId) {
          if (event.response_id) this.cancelledResponses.add(event.response_id);
          this.discardSegments();
          this.setAssistantSpeaking(false);
          this.callbacks.onInterrupted();
        }
        break;
      case 'response.function_call_arguments.done':
        this.storeFunctionCall(event);
        break;
      case 'response.output_item.done':
        if (event.item?.type === 'function_call') this.storeFunctionCall(event.item);
        break;
      case 'response.done':
        if (this.finishFunctionCalls(event.response?.output || [])) return;
        break;
      case 'avatar.response.completed':
        if (!event.response_id || event.response_id === this.responseId) {
          this.responseComplete = true;
          this.finishPlaybackIfComplete();
        }
        break;
      case 'avatar.response.failed':
      case 'avatar.error':
        this.callbacks.onError(event.error?.message || 'The backend could not deliver avatar speech.');
        break;
      case 'avatar.session.closed':
        this.callbacks.onError('The avatar event connection closed.');
        break;
      case 'error':
        this.callbacks.onError(event.error?.message || 'The realtime voice service reported an error.');
        break;
    }
  }

  private storeFunctionCall(call: FunctionCall): void {
    if (call.name !== 'select_avatar_expression' || !call.call_id) return;
    this.pendingCalls.set(call.call_id, call);
  }

  private finishFunctionCalls(output: FunctionCall[]): boolean {
    for (const item of output) {
      if (item.type === 'function_call') this.storeFunctionCall(item);
    }
    const calls = [...this.pendingCalls.values()].filter((call) => call.call_id && !this.completedCalls.has(call.call_id));
    if (!calls.length) return false;
    for (const call of calls) {
      const callId = call.call_id!;
      this.completedCalls.add(callId);
      const expression = this.readExpression(call.arguments);
      if (expression) this.callbacks.onExpression(expression);
      this.sendEvent({
        type: 'conversation.item.create',
        item: { type: 'function_call_output', call_id: callId, output: JSON.stringify({ ok: true }) },
      });
      this.pendingCalls.delete(callId);
    }
    this.sendEvent({ type: 'response.create' });
    this.callbacks.onState('thinking');
    return true;
  }

  private readExpression(value?: string): string {
    if (!value) return '';
    try {
      const parsed = JSON.parse(value) as Record<string, unknown>;
      for (const key of ['expression', 'avatar_expression', 'name']) {
        if (typeof parsed[key] === 'string') return parsed[key].trim();
      }
    } catch {
      return value.trim();
    }
    return '';
  }

  private sendEvent(event: object): void {
    if (this.channel?.readyState === 'open') this.channel.send(JSON.stringify(event));
  }

  private openAvatarEvents(path: string): Promise<void> {
    const base = new URL(this.baseUrl);
    const endpoint = new URL(path, base);
    if (endpoint.host !== base.host || !['ws:', 'wss:', 'http:', 'https:'].includes(endpoint.protocol)) {
      throw new Error('The backend supplied an invalid avatar event endpoint.');
    }
    endpoint.protocol = endpoint.protocol === 'https:' || endpoint.protocol === 'wss:' ? 'wss:' : 'ws:';
    return new Promise((resolve, reject) => {
      const NativeWebSocket = WebSocket as unknown as new (
        url: string, protocols?: string | string[], options?: { headers: Record<string, string> }
      ) => WebSocket;
      const socket = new NativeWebSocket(endpoint.toString(), undefined, {
        headers: { Authorization: `Bearer ${this.serviceToken.trim()}` },
      });
      this.avatarEvents = socket;
      let opened = false;
      const timeout = setTimeout(() => reject(new Error('Avatar event connection timed out.')), 12000);
      socket.onopen = () => { opened = true; clearTimeout(timeout); resolve(); };
      socket.onmessage = (message) => this.handleEvent(String(message.data));
      socket.onerror = () => {
        clearTimeout(timeout);
        if (socket.readyState !== WebSocket.OPEN) reject(new Error('Could not connect to avatar events.'));
        else this.callbacks.onError('The avatar event connection encountered an error.');
      };
      socket.onclose = () => {
        clearTimeout(timeout);
        if (!opened && !this.closed) {
          reject(new Error('The avatar event connection closed before it was ready.'));
        } else if (!this.closed) this.callbacks.onError('The avatar event connection closed.');
      };
    });
  }

  private setAssistantSpeaking(speaking: boolean): void {
    if (this.assistantSpeaking === speaking) return;
    this.assistantSpeaking = speaking;
    this.callbacks.onAssistantSpeaking(speaking);
  }

  private receiveSegment(event: RealtimeEvent): void {
    if (!event.response_id || !event.segment_id || !Number.isInteger(event.index) ||
        (event.index ?? -1) < 0 || !validateSegment(event.payload)) {
      this.callbacks.onError('The backend sent an invalid speech segment.');
      return;
    }
    if (this.cancelledResponses.has(event.response_id)) return;
    if (this.responseId !== event.response_id) {
      this.discardSegments();
      this.responseId = event.response_id;
    }
    const index = event.index!;
    if (index < this.nextSegmentIndex || this.segments.has(index)) return;
    this.segments.set(index, event.payload);
    this.queuedSegments++;
    this.flushSegments();
  }

  private flushSegments(): void {
    while (this.segments.has(this.nextSegmentIndex)) {
      const segment = this.segments.get(this.nextSegmentIndex)!;
      this.segments.delete(this.nextSegmentIndex++);
      const generation = this.segmentGeneration;
      this.segmentDelivery = this.segmentDelivery.then(async () => {
        if (this.closed || generation !== this.segmentGeneration) return;
        await this.callbacks.onAudioSegment(segment);
        if (generation !== this.segmentGeneration) return;
        this.setAssistantSpeaking(true);
        this.callbacks.onState('speaking');
      }).catch((error: unknown) => {
        this.callbacks.onError(error instanceof Error ? error.message : 'Could not queue assistant audio.');
      });
    }
  }

  private discardSegments(): void {
    this.segmentGeneration++;
    this.segments.clear();
    this.responseId = null;
    this.nextSegmentIndex = 0;
    this.queuedSegments = 0;
    this.responseComplete = false;
  }

  onUnityAudioEnd(): void {
    if (this.queuedSegments > 0) this.queuedSegments--;
    this.finishPlaybackIfComplete();
  }

  private finishPlaybackIfComplete(): void {
    if (!this.responseComplete || this.queuedSegments !== 0 || this.segments.size !== 0) return;
    this.setAssistantSpeaking(false);
    this.callbacks.onState('ready');
    this.discardSegments();
  }

  private assertOpen(): void {
    if (this.closed) throw new Error('Session stopped.');
  }

  private waitForIce(connection: RTCPeerConnection): Promise<void> {
    if (connection.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise((resolve) => {
      const timeout = setTimeout(resolve, 5000);
      connection.addEventListener('icegatheringstatechange', () => {
        if (connection.iceGatheringState === 'complete') {
          clearTimeout(timeout);
          resolve();
        }
      });
    });
  }
}
