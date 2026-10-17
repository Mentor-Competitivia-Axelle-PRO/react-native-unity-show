import {
  mediaDevices,
  RTCPeerConnection,
  RTCSessionDescription,
  type MediaStream,
} from 'react-native-webrtc';
import { setCommunicationSpeaker } from 'react-native-unity-show';

export type VoiceState = 'disconnected' | 'connecting' | 'ready' | 'listening' | 'thinking' | 'speaking';
const MIN_SPEECH_SEGMENT_LENGTH = 60;
const MAX_SPEECH_SEGMENT_LENGTH = 180;
type VoiceCallbacks = {
  onState(state: VoiceState): void;
  onTurnStart(): void;
  onAssistantSegment(text: string): void;
  onTurnDone(): void;
  onInterrupted(): void;
  onError(message: string): void;
};

type RealtimeEvent = {
  type?: string;
  delta?: string;
  text?: string;
  error?: { message?: string };
};

export class RealtimeVoice {
  private connection: RTCPeerConnection | null = null;
  private microphone: MediaStream | null = null;
  private channel: ReturnType<RTCPeerConnection['createDataChannel']> | null = null;
  private request: AbortController | null = null;
  private assistantText = '';
  private pendingSpeechText = '';
  private turnStarted = false;
  private closed = false;
  private microphoneEnabled = true;
  private assistantSpeaking = false;

  constructor(private readonly callbacks: VoiceCallbacks) {}

  async connect(apiKey: string): Promise<void> {
    this.closed = false;
    this.callbacks.onState('connecting');
    this.request = new AbortController();

    try {
      if (!apiKey.trim()) {
        throw new Error('Enter your OpenAI API key.');
      }
      const tokenResponse = await fetch('https://api.openai.com/v1/realtime/client_secrets', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey.trim()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          session: {
            type: 'realtime',
            model: 'gpt-realtime-2.1',
            output_modalities: ['text'],
            instructions:
              'You are Isidore, a calm executive communication coach. Teach executives how to speak in executive situations such as board meetings, difficult conversations, presentations, and negotiations. Give practical, concise guidance and example wording. Ask one useful follow-up question when appropriate. Be honest about uncertainty.',
            audio: {
              input: {
                transcription: { model: 'gpt-4o-mini-transcribe' },
                turn_detection: { type: 'semantic_vad' },
              },
            },
          },
        }),
        signal: this.request.signal,
      });
      if (!tokenResponse.ok) {
        throw new Error(`OpenAI session request failed (${tokenResponse.status}). Check your API key and project access.`);
      }
      const tokenData = await tokenResponse.json();
      if (typeof tokenData.value !== 'string') {
        throw new Error('OpenAI returned an unexpected session response.');
      }
      this.assertOpen();

      const microphone = await mediaDevices.getUserMedia({ audio: true, video: false });
      this.microphone = microphone;
      this.updateMicrophoneTrack();
      this.assertOpen();

      const connection = new RTCPeerConnection({ iceServers: [] });
      this.connection = connection;
      connection.addTrack(microphone.getAudioTracks()[0], microphone);
      const channel = connection.createDataChannel('oai-events');
      this.channel = channel;
      channel.addEventListener('open', () => this.callbacks.onState('ready'));
      channel.addEventListener('message', (message) => this.handleEvent(String(message.data)));
      channel.addEventListener('error', () => this.callbacks.onError('The voice connection encountered an error.'));

      const offer = await connection.createOffer();
      await connection.setLocalDescription(offer);
      await this.waitForIce(connection);
      this.assertOpen();

      const sdpResponse = await fetch('https://api.openai.com/v1/realtime/calls', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenData.value}`,
          'Content-Type': 'application/sdp',
        },
        body: connection.localDescription?.sdp || offer.sdp,
        signal: this.request.signal,
      });
      if (!sdpResponse.ok) throw new Error(`Voice connection failed (${sdpResponse.status}).`);
      const answer = await sdpResponse.text();
      this.assertOpen();
      await connection.setRemoteDescription(new RTCSessionDescription({ type: 'answer', sdp: answer }));
      await setCommunicationSpeaker(true).catch((error) => {
        console.warn('Could not route avatar audio to the speaker:', error);
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not connect.';
      this.close();
      if (message !== 'Session stopped.') this.callbacks.onError(message);
      throw error;
    }
  }

  sendText(text: string): void {
    if (!this.channel || this.channel.readyState !== 'open') {
      throw new Error('Connect to the avatar first.');
    }
    const value = text.trim();
    if (!value) return;
    this.startTurn();
    this.callbacks.onState('thinking');
    this.channel.send(JSON.stringify({
      type: 'conversation.item.create',
      item: { type: 'message', role: 'user', content: [{ type: 'input_text', text: value }] },
    }));
    this.channel.send(JSON.stringify({ type: 'response.create', response: { output_modalities: ['text'] } }));
  }

  setMicrophoneEnabled(enabled: boolean): void {
    this.microphoneEnabled = enabled;
    this.updateMicrophoneTrack();
  }

  setAssistantSpeaking(speaking: boolean): void {
    this.assistantSpeaking = speaking;
    this.updateMicrophoneTrack();
  }

  private updateMicrophoneTrack(): void {
    this.microphone?.getAudioTracks().forEach((track) => {
      track.enabled = this.microphoneEnabled && !this.assistantSpeaking;
    });
  }

  close(): void {
    this.closed = true;
    this.assistantSpeaking = false;
    this.turnStarted = false;
    this.pendingSpeechText = '';
    this.callbacks.onInterrupted();
    this.request?.abort();
    if (this.channel?.readyState === 'open') {
      this.channel.send(JSON.stringify({ type: 'session.close' }));
    }
    this.channel?.close();
    this.connection?.close();
    this.microphone?.getTracks().forEach((track) => track.stop());
    void setCommunicationSpeaker(false).catch(() => {});
    this.channel = null;
    this.connection = null;
    this.microphone = null;
    this.callbacks.onState('disconnected');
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

  private handleEvent(raw: string): void {
    let event: RealtimeEvent;
    try { event = JSON.parse(raw) as RealtimeEvent; } catch { return; }
    switch (event.type) {
      case 'input_audio_buffer.speech_started':
        this.turnStarted = false;
        this.pendingSpeechText = '';
        this.callbacks.onInterrupted();
        this.callbacks.onState('listening');
        break;
      case 'input_audio_buffer.speech_stopped':
        this.startTurn();
        this.callbacks.onState('thinking');
        break;
      case 'response.created':
        this.startTurn();
        this.assistantText = '';
        this.pendingSpeechText = '';
        this.callbacks.onState('thinking');
        break;
      case 'response.output_text.delta':
        this.assistantText += event.delta || '';
        this.pendingSpeechText += event.delta || '';
        this.flushSpeechSegments(false);
        break;
      case 'response.output_text.done':
        if (!this.assistantText && event.text) {
          this.assistantText = event.text;
          this.pendingSpeechText = event.text;
        }
        break;
      case 'response.done':
        this.flushSpeechSegments(true);
        this.callbacks.onTurnDone();
        this.turnStarted = false;
        break;
      case 'error':
        this.callbacks.onError(event.error?.message || 'The voice service reported an error.');
        break;
    }
  }

  private startTurn(): void {
    if (this.turnStarted) return;
    this.turnStarted = true;
    this.callbacks.onTurnStart();
  }

  private flushSpeechSegments(force: boolean): void {
    while (this.pendingSpeechText.trim()) {
      let cut = -1;
      for (const punctuation of this.pendingSpeechText.matchAll(/[.!?;:](?=\s|$)/g)) {
        const boundary = punctuation.index! + 1;
        if (boundary >= MIN_SPEECH_SEGMENT_LENGTH && boundary <= MAX_SPEECH_SEGMENT_LENGTH) {
          cut = boundary;
          break;
        }
        if (boundary > MAX_SPEECH_SEGMENT_LENGTH) break;
      }
      if (cut < 0 && this.pendingSpeechText.length > MAX_SPEECH_SEGMENT_LENGTH) {
        cut = this.pendingSpeechText.lastIndexOf(' ', MAX_SPEECH_SEGMENT_LENGTH);
      }
      if (cut < 0) {
        if (!force) return;
        cut = this.pendingSpeechText.length;
      }
      const segment = this.pendingSpeechText.slice(0, cut).trim();
      this.pendingSpeechText = this.pendingSpeechText.slice(cut).trimStart();
      if (segment) this.callbacks.onAssistantSegment(segment);
    }
  }
}
