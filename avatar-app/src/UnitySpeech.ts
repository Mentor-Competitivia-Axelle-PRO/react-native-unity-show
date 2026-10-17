import { boostWavSpeech } from './WavVolume';

export type SpeechTimepoint = {
  markName: string;
  timeSeconds: number;
  endTimeSeconds: number;
};

export type UnityAudioPayload = {
  format: 'wav';
  base64: string;
  text: string;
  timepoints?: SpeechTimepoint[];
};

type SpeechHooks = {
  onChunk(payload: UnityAudioPayload): Promise<void>;
  onFinished(): void;
  onError(message: string): void;
};

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const MAX_CONCURRENT_SPEECH_REQUESTS = 2;

type SpeechResult = { payload: UnityAudioPayload } | { error: unknown };
type SpeechTurn = {
  pending: string[];
  jobs: Promise<SpeechResult>[];
  requests: Set<AbortController>;
  processing: boolean;
  modelDone: boolean;
  finished: boolean;
};

function newTurn(): SpeechTurn {
  return { pending: [], jobs: [], requests: new Set(), processing: false, modelDone: false, finished: false };
}

function toBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index];
    const b = bytes[index + 1];
    const c = bytes[index + 2];
    parts.push(
      BASE64_ALPHABET[a >> 2],
      BASE64_ALPHABET[((a & 3) << 4) | ((b ?? 0) >> 4)],
      b === undefined ? '=' : BASE64_ALPHABET[((b & 15) << 2) | ((c ?? 0) >> 6)],
      c === undefined ? '=' : BASE64_ALPHABET[c & 63],
    );
  }
  return parts.join('');
}

function wavDuration(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const label = (offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));
  if (bytes.length < 44 || label(0) !== 'RIFF' || label(8) !== 'WAVE') {
    throw new Error('OpenAI returned audio that is not a WAV file.');
  }
  let sampleRate = 0;
  let channels = 0;
  let bitsPerSample = 0;
  let format = 0;
  let dataBytes = 0;
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const chunkSize = view.getUint32(offset + 4, true);
    if (label(offset) === 'fmt ' && chunkSize >= 16 && offset + 24 <= bytes.length) {
      format = view.getUint16(offset + 8, true);
      channels = view.getUint16(offset + 10, true);
      sampleRate = view.getUint32(offset + 12, true);
      bitsPerSample = view.getUint16(offset + 22, true);
    }
    if (label(offset) === 'data') dataBytes = Math.min(chunkSize, bytes.length - offset - 8);
    offset += 8 + chunkSize + (chunkSize % 2);
  }
  if (format !== 1 || channels !== 1 || bitsPerSample !== 16 || sampleRate <= 0 || dataBytes <= 0) {
    throw new Error('Unity requires mono PCM16 WAV audio.');
  }
  return dataBytes / (sampleRate * 2);
}

function estimatedTimepoints(text: string, duration: number): SpeechTimepoint[] | undefined {
  const words = text.match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu);
  if (!words?.length) return undefined;
  // The Speech API returns audio without word timestamps. Keep Unity's word
  // marks available without holding playback for a second network request.
  const weights = words.map((word) => Math.max(2, word.length));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let elapsed = 0;
  return weights.map((weight, index) => {
    const start = duration * elapsed / total;
    elapsed += weight;
    return { markName: `w${index}`, timeSeconds: start, endTimeSeconds: duration * elapsed / total };
  });
}

export class UnitySpeech {
  private turn = newTurn();

  constructor(private readonly apiKey: string, private readonly hooks: SpeechHooks) {}

  beginTurn(): void {
    this.cancel();
  }

  enqueue(text: string): void {
    const chunk = text.trim();
    if (!chunk) return;
    this.turn.pending.push(chunk);
    this.schedule(this.turn);
  }

  finish(): void {
    this.turn.modelDone = true;
    this.schedule(this.turn);
  }

  cancel(): void {
    const oldTurn = this.turn;
    this.turn = newTurn();
    oldTurn.requests.forEach((request) => request.abort());
  }

  private schedule(turn: SpeechTurn): void {
    if (turn !== this.turn) return;
    while (turn.pending.length && turn.jobs.length < MAX_CONCURRENT_SPEECH_REQUESTS) {
      const text = turn.pending.shift()!;
      const request = new AbortController();
      turn.requests.add(request);
      // Handle failures immediately so a prefetched request cannot produce an
      // unhandled rejection while an earlier segment is still being delivered.
      const job = this.synthesize(text, request)
        .then((payload): SpeechResult => ({ payload }), (error): SpeechResult => ({ error }))
        .finally(() => turn.requests.delete(request));
      turn.jobs.push(job);
    }
    void this.pump(turn);
  }

  private async pump(turn: SpeechTurn): Promise<void> {
    if (turn.processing || turn !== this.turn) return;
    turn.processing = true;
    try {
      while (turn.jobs.length && turn === this.turn) {
        const result = await turn.jobs[0];
        if (turn !== this.turn) return;
        turn.jobs.shift();
        this.schedule(turn);
        if ('error' in result) throw result.error;
        await this.hooks.onChunk(result.payload);
      }
      if (turn.modelDone && !turn.finished && turn === this.turn && !turn.pending.length) {
        turn.finished = true;
        this.hooks.onFinished();
      }
    } catch (error) {
      if (turn === this.turn) {
        turn.requests.forEach((request) => request.abort());
        turn.pending = [];
        turn.jobs = [];
        this.hooks.onError(error instanceof Error ? error.message : 'Could not prepare Isidore’s speech.');
        if (!turn.finished) {
          turn.finished = true;
          this.hooks.onFinished();
        }
      }
    } finally {
      turn.processing = false;
      if (turn === this.turn && turn.jobs.length) void this.pump(turn);
    }
  }

  private async synthesize(text: string, request: AbortController): Promise<UnityAudioPayload> {
    const speech = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-4o-mini-tts',
        voice: 'marin',
        input: text,
        instructions: 'Speak naturally and clearly as Isidore, a calm executive communication coach.',
        response_format: 'wav',
      }),
      signal: request.signal,
    });
    if (!speech.ok) throw new Error(`OpenAI speech request failed (${speech.status}).`);
    const bytes = new Uint8Array(await speech.arrayBuffer());
    const duration = wavDuration(bytes);
    boostWavSpeech(bytes);
    const timepoints = estimatedTimepoints(text, duration);
    return { format: 'wav', base64: toBase64(bytes), text, ...(timepoints ? { timepoints } : {}) };
  }
}
