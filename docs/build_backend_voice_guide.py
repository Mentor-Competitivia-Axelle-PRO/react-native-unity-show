from docx import Document
from docx.shared import Inches, Pt
from docx.enum.text import WD_BREAK

OUT = 'docs/backend_realtime_voice_integration.docx'
d = Document()
s = d.sections[0]
s.page_width, s.page_height = Inches(8.5), Inches(11)
s.top_margin = s.bottom_margin = Inches(.72)
s.left_margin = s.right_margin = Inches(.82)
styles = d.styles
styles['Normal'].font.name = 'Aptos'
styles['Normal'].font.size = Pt(10.5)
styles['Normal'].paragraph_format.space_after = Pt(6)
for name, size in [('Title', 18), ('Heading 1', 13), ('Heading 2', 11)]:
    styles[name].font.name = 'Aptos'
    styles[name].font.size = Pt(size)
    styles[name].font.color.rgb = __import__('docx').shared.RGBColor(0, 0, 0)

def p(t, style=None): return d.add_paragraph(t, style)
def h(t): d.add_heading(t, 1)
def bullet(t): p(t, 'List Bullet')

d.add_paragraph('Backend Realtime Voice Integration Guide', 'Title')
p('Implementation contract for the Isidore backend and React Native Unity client')
p('The previously working direct OpenAI flow paired each completed assistant text segment with speech synthesized from that exact text. Unity received the segment as one ordered payload containing WAV audio, text, and estimated word marks before playback. Preserve that pairing when moving synthesis to the company backend. WebRTC carried microphone input and model text in that version; it did not carry the assistant audio that drove Unity lip sync.')
h('Verified previous behavior')
bullet('React Native established an OpenAI Realtime WebRTC call with output_modalities: ["text"]. It accumulated text deltas and emitted completed sentence sized segments.')
bullet('For every segment, the client called OpenAI /v1/audio/speech with input equal to that segment and response_format: "wav". The generated file was mono PCM16 WAV.')
bullet('The client calculated WAV duration and estimated each word interval from word length. These marks were estimates, not timestamps returned by OpenAI.')
bullet('It queued {format:"wav", base64, text, timepoints} to AvatarRoot.QueueAudio in segment order. Unity built text visemes before starting its AudioSource.')
h('Required backend segment contract')
p('Emit one immutable speech segment for each piece of assistant text. The backend must synthesize the audio from the same final text it sends in the segment. Do not send a paraphrased transcript, an independent model transcript, or a later revised sentence as the alignment source.')
p('Each segment requires: session_id, response_id, segment_id, sequence (monotonic within response), text (exact synthesis input), audio format and sample rate/channels, audio bytes or a bounded stream, duration or frame count, and final=true. Include word boundaries when the synthesis engine provides them. Send a response_complete event after the last segment. All events must carry stable IDs so retries and interruption cannot cross responses.')
p('Preferred format is mono PCM16 WAV for exact parity with the proven client. For lower latency, PCM16 chunks are acceptable if the backend sends segment metadata before the first audible frame and every chunk includes segment_id, sequence, sample offset, frame count, sample rate, and channels. The final chunk must declare total frames. WebRTC audio can remain the transport, but the metadata and audio must have a shared sample clock and segment ID.')
h('Example segment metadata')
p('{"type":"avatar.speech.segment","session_id":"s1","response_id":"r1","segment_id":"r1-0","sequence":0,"text":"One moment while I get us started.","format":"pcm16","sample_rate":24000,"channels":1,"total_frames":62400,"word_marks":[{"word":"One","start_frame":0,"end_frame":5200}],"final":true}')

p(' ', None).add_run().add_break(WD_BREAK.PAGE)
h('Delivery and playback rules')
bullet('Backend: finalize the segment text, synthesize that exact text, derive word marks from the produced audio if available, and publish the metadata before or atomically with the first audio chunk. Keep segment order stable.')
bullet('Client: group metadata and PCM by session_id, response_id, and segment_id. Verify continuous sample offsets, matching sample format, and increasing sequence. Buffer enough audio to start smoothly, then send Unity the matching text and marks before playback begins.')
bullet('Unity: build viseme cues for the segment before AudioSource.Play. Advance cues using the AudioSource sample position. Gate the mouth with the actual waveform and stop at the final frame. Do not use the current broad frequency fallback as the primary articulation path.')
bullet('Interruption: send response_cancelled with response_id. The client must discard buffered and late chunks for that response, stop Unity audio, clear its viseme timeline, and accept a new response ID.')
h('Timing and accuracy')
p('The old implementation achieved convincing motion by matching synthesis input text to each WAV and estimating word intervals from its measured duration. That does not guarantee phoneme accurate alignment. For stronger synchronization, return word or phoneme offsets measured against the exact output audio frames. Frame offsets avoid clock drift across WebRTC, JavaScript, and Unity. If only text deltas and a separate remote audio track are supplied, the client cannot prove which text corresponds to each played frame or recover exact word timing after playback starts.')
h('Acceptance checks')
bullet('For a two sentence response, verify two ordered segment IDs; each text exactly equals the synthesizer input; audio duration and final frame count agree; every word mark lies within its segment.')
bullet('Confirm metadata reaches the client before the segment is audible and Unity logs cue creation before AudioSource.Play. The first consonant and final word should articulate at the matching audio positions.')
bullet('Interrupt halfway through a segment. No queued PCM or visemes from the cancelled response may play after the new response begins.')
h('Current integration gap')
p('The current company WebRTC path begins PCM playback on audio or transcript delta, but sends OnReceiveText only when response.output_audio_transcript.done arrives. The observed phone test started Unity PCM playback at 04:00:28.136 and delivered its corresponding transcript at 04:00:28.937. The current Unity PCM coroutine calls AnalyzeClipWindow and ApplyAdvancedLipSyncFrame without BuildVisemeTimeline. Backend pairing and a client/Unity playback update are both needed to restore the proven behavior.')
p('Source review: repository commit 6a0bd314, avatar-app/src/RealtimeVoice.ts, UnitySpeech.ts, App.tsx; current AudioManagerRNBridge.cs and phone log from 27 November 2026.')
d.save(OUT)
