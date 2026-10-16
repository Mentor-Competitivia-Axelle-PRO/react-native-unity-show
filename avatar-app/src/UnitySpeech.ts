import * as FileSystem from 'expo-file-system/legacy';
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

type TranscribedWord = { word?: string; start?: number; end?: number };

type SpeechHooks = {
  onChunk(payload: UnityAudioPayload): Promise<void>;
  onFinished(): void;
  onError(message: string): void;
};

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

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

function validTimepoints(words: TranscribedWord[] | undefined, duration: number): SpeechTimepoint[] | undefined {
  if (!words?.length) return undefined;
  // Unity numbers marks against spoken words, so a split or punctuation-only
  // transcription token would shift every following viseme.
  if (words.some((word) =>
    (word.word?.match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu) || []).length !== 1)) return undefined;
  let previousStart = -1;
  const points: SpeechTimepoint[] = [];
  for (const [index, word] of words.entries()) {
    const start = word.start;
    const end = word.end;
    if (!word.word?.trim() || typeof start !== 'number' || typeof end !== 'number' ||
        !Number.isFinite(start) || !Number.isFinite(end) || start < 0 ||
        start < previousStart || start >= end || start >= duration || end > duration + 0.05) return undefined;
    points.push({ markName: `w${index}`, timeSeconds: start, endTimeSeconds: Math.min(end, duration) });
    previousStart = start;
  }
  return points;
}

export class UnitySpeech {
  private queue: string[] = [];
  private processing = false;
  private modelDone = false;
  private generation = 0;
  private request: AbortController | null = null;
  private uploadTask: FileSystem.UploadTask | null = null;

  constructor(private readonly apiKey: string, private readonly hooks: SpeechHooks) {}

  beginTurn(): void {
    this.cancel();
  }

  enqueue(text: string): void {
    const chunk = text.trim();
    if (!chunk) return;
    this.queue.push(chunk);
    void this.pump();
  }

  finish(): void {
    this.modelDone = true;
    void this.pump();
  }

  cancel(): void {
    this.generation += 1;
    this.request?.abort();
    this.request = null;
    void this.uploadTask?.cancelAsync().catch(() => {});
    this.uploadTask = null;
    this.queue = [];
    this.modelDone = false;
  }

  private async pump(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    const turn = this.generation;
    try {
      while (this.queue.length && turn === this.generation) {
        const text = this.queue.shift()!;
        const payload = await this.synthesizeAndAlign(text);
        if (turn !== this.generation) return;
        await this.hooks.onChunk(payload);
      }
      if (this.modelDone && turn === this.generation) this.hooks.onFinished();
    } catch (error) {
      if (turn === this.generation) {
        this.queue = [];
        this.hooks.onError(error instanceof Error ? error.message : 'Could not prepare Isidore’s speech.');
        this.hooks.onFinished();
      }
    } finally {
      this.request = null;
      this.processing = false;
      if (turn !== this.generation && this.queue.length) void this.pump();
    }
  }

  private async synthesizeAndAlign(text: string): Promise<UnityAudioPayload> {
    const request = new AbortController();
    this.request = request;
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
    const base64 = toBase64(bytes);
    if (!FileSystem.cacheDirectory) throw new Error('The device has no audio cache directory.');
    const fileUri = `${FileSystem.cacheDirectory}isidore-${Date.now()}-${Math.random().toString(36).slice(2)}.wav`;
    await FileSystem.writeAsStringAsync(fileUri, base64, { encoding: FileSystem.EncodingType.Base64 });
    try {
      const upload = FileSystem.createUploadTask('https://api.openai.com/v1/audio/transcriptions', fileUri, {
        httpMethod: 'POST',
        uploadType: FileSystem.FileSystemUploadType.MULTIPART,
        fieldName: 'file',
        mimeType: 'audio/wav',
        headers: { Authorization: `Bearer ${this.apiKey}` },
        parameters: {
          model: 'whisper-1',
          response_format: 'verbose_json',
          'timestamp_granularities[]': 'word',
          prompt: text,
        },
      });
      this.uploadTask = upload;
      const transcription = await upload.uploadAsync();
      if (!transcription) throw new Error('OpenAI word alignment was interrupted.');
      if (transcription.status < 200 || transcription.status >= 300) {
        throw new Error(`OpenAI word alignment failed (${transcription.status}).`);
      }
      const result = JSON.parse(transcription.body) as { text?: string; words?: TranscribedWord[] };
      const spokenText = result.words?.length
        ? result.words.map((word) => word.word?.trim() || '').join(' ').replace(/\s+([,.!?;:])/g, '$1').trim()
        : result.text?.trim() || text;
      const timepoints = validTimepoints(result.words, duration);
      return { format: 'wav', base64, text: spokenText, ...(timepoints ? { timepoints } : {}) };
    } finally {
      this.uploadTask = null;
      await FileSystem.deleteAsync(fileUri, { idempotent: true }).catch(() => {});
    }
  }
}
