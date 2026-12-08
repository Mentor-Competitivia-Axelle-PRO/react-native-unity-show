from docx import Document
from docx.shared import Inches, Pt
from docx.enum.text import WD_BREAK

OUT = 'output/docs/isidore-realtime-text-audio-contract.docx'
d = Document()
s = d.sections[0]
s.page_width, s.page_height = Inches(8.5), Inches(11)
s.top_margin = s.bottom_margin = Inches(.7)
s.left_margin = s.right_margin = Inches(.8)
styles = d.styles
styles['Normal'].font.name = 'Aptos'
styles['Normal'].font.size = Pt(9)
styles['Normal'].paragraph_format.space_after = Pt(5)
for name, size in [('Title', 17), ('Heading 1', 12), ('Heading 2', 10)]:
    styles[name].font.name = 'Aptos'
    styles[name].font.size = Pt(size)
    styles[name].font.color.rgb = __import__('docx').shared.RGBColor(0,0,0)

def p(t): d.add_paragraph(t)
def h(t): d.add_heading(t, 1)
def code(t):
    q=d.add_paragraph()
    q.paragraph_format.left_indent=Inches(.18)
    q.paragraph_format.space_after=Pt(7)
    r=q.add_run(t); r.font.name='Consolas'; r.font.size=Pt(7.5)

d.add_paragraph('Isidore realtime text and audio integration', 'Title')
p('Backend implementation guide  |  27 November 2026  |  Intended for the V2V service team')
p('The working direct OpenAI implementation used WebRTC for microphone input and text events, then synthesized each completed text segment as a mono PCM16 WAV. The mobile app sent one Unity QueueAudio payload containing the exact synthesis input, WAV bytes, and estimated word timepoints. This guide preserves that proven text and audio pairing while moving synthesis and delivery to the company backend.')
h('Observed reference behavior')
p('The old client requested a text-only realtime response. It accumulated text deltas into sentence-sized segments, called the speech endpoint separately for each segment, validated the returned mono PCM16 WAV, estimated word boundaries from that segment’s actual audio duration, and queued segments in order. Unity built phoneme shapes from payload.text and used payload.timepoints against its AudioSource clock. These were estimated word timings, not timestamps supplied by OpenAI.')
h('Required transport and turn setup')
p('Keep the authenticated WebRTC offer and answer at POST /v1/avatar/realtime/calls. Carry the user microphone as the outbound audio track and use the oai-events data channel for turn and segment metadata. The backend must generate assistant text first, synthesize that exact immutable segment text, then deliver its matched audio and metadata under one session, response, and segment ID. The current standalone remote audio track plus late response.output_audio_transcript.done does not provide this guarantee.')
code('POST /v1/avatar/realtime/calls\nAuthorization: Bearer <VOICE_SERVICE_TOKEN>\nContent-Type: application/json\nAccept: application/sdp\n\n{"sdp":"v=0\\r\\n...","scenario":{"scenario_id":"executive-communication-coaching","version":"draft-1","title":"Executive communication coaching","counterpart_role":"an executive communication coach","objective":"practise clear, confident communication in executive situations","context":"..."},"controls":{"pressure":"medium","pulse":"balanced","vad_threshold":0.5,"silence_ms":700},"avatar_cues":true,"save_transcript":false}')
p('Response: HTTP 200, Content-Type: application/sdp, X-Session-ID: <id>; body is the SDP answer. Preserve existing input_audio_buffer.speech_started, input_audio_buffer.speech_stopped, response.created, response.done, and interruption events. Do not send a service token in events or logs.')
h('Segment delivery contract')
p('Recommended compatibility mode: send one complete speech segment over the data channel as a JSON event after synthesis. It can be queued immediately in Unity and reproduces the original QueueAudio behavior exactly. Base64 increases transfer size, so keep segments near sentence length (the old client targeted roughly 60–180 characters), prefetch up to two synthesis jobs, and deliver in sequence order. A binary channel is an optional later optimization; its envelope and ordering rules must remain identical.')
code('{"type":"avatar.speech.segment","session_id":"sess_123","response_id":"resp_7","segment_id":"resp_7:0","sequence":0,"audio":{"format":"wav","encoding":"pcm_s16le","sample_rate":24000,"channels":1,"base64":"UklGR..."},"text":"Hello Isidore.","timepoints":[{"markName":"w0","timeSeconds":0.00,"endTimeSeconds":0.32},{"markName":"w1","timeSeconds":0.32,"endTimeSeconds":0.90}],"duration_seconds":0.90,"alignment_source":"estimated","final":true}')
p('The timepoints array must cover every spoken word in text, in order, with marks w0, w1, …; times are relative to this segment’s audio start. End time must not exceed duration_seconds. If the TTS engine supplies real alignment, use it. Otherwise estimate from the exact synthesized WAV duration and word lengths, as the old client did. Label estimates in an optional alignment_source field.')

d.add_page_break()
h('Realtime streaming alternative')
p('If the backend must stream the assistant’s WebRTC audio track, emit a committed segment descriptor before its first audible PCM frame. Use the same response_id and segment_id on every metadata event. Report PCM frame offsets in the track’s sample clock so Unity can align visemes to what it actually plays. A completed transcript emitted after playback cannot animate earlier words. A text delta is provisional and must never be treated as the finalized synthesis input unless the backend commits it.')
code('{"type":"avatar.speech.segment.begin","session_id":"sess_123","response_id":"resp_7","segment_id":"resp_7:0","sequence":0,"text":"One moment while I get us started.","sample_rate":48000,"channels":1,"first_audio_frame":153600,"timepoints":[{"markName":"w0","start_frame":153600,"end_frame":161280}],"alignment_source":"tts"}\n{"type":"avatar.speech.segment.end","response_id":"resp_7","segment_id":"resp_7:0","last_audio_frame":236160}')
p('This alternative requires native PCM capture to label frames with the corresponding response and segment. The current Android bridge captures mixed playout without an ID, so metadata alone cannot reliably bind text to captured audio. The backend and mobile bridge must implement this together. Until then, use complete WAV segments for the proven behavior.')
h('Ordering, interruption, and validation')
p('Send response.created before any segment. Segment sequence numbers start at zero and increase without gaps; send response.done only after all segments have been committed. On barge-in, emit response.cancelled with response_id, stop producing its audio, and discard queued segments and PCM belonging to that response. The next response must use a new response_id. Retries may repeat a segment_id; clients deduplicate by ID. Never revise a committed text field after its audio has begun.')
code('{"type":"response.cancelled","session_id":"sess_123","response_id":"resp_7","reason":"user_interruption"}\n{"type":"avatar.speech.error","session_id":"sess_123","response_id":"resp_7","segment_id":"resp_7:1","code":"synthesis_failed","message":"Unable to synthesize segment"}')
p('Validate before delivery: WAV RIFF/WAVE header, PCM format 1, mono, 16-bit, positive sample rate and data length; duration_seconds = PCM data bytes / (sample_rate × 2). Verify that text exactly equals the TTS input, every word has one ordered timepoint, and segment IDs and sequence numbers match the response. Fail the segment explicitly instead of emitting mismatched audio or silent fallback.')
h('Mobile and Unity handoff')
p('For avatar.speech.segment, the app maps audio.format, audio.base64, text, and timepoints into Unity AvatarRoot.QueueAudio. It queues each segment in sequence order; Unity decodes the WAV, builds its text-guided visemes, and plays the same clip through its AudioSource. Unity audioStart and audioEnd events gate speaking state. The app should not call OnReceiveText as a separate late lip-sync input. For a streaming implementation, add a new tagged PCM segment API and drive visemes from exact frame offsets before playback.')
h('Acceptance check')
p('Test two consecutive spoken segments, a long word and a plosive-heavy phrase, and interruption during speech. Log response_id, segment_id, sequence, text hash, audio duration, timepoint count, first/last audio frame, and Unity audioStart/audioEnd. Confirm the text hash belongs to the synthesis input, each word cue occurs during its matching audio, no segment is replayed, and interruption clears the prior response. Keep transcripts out of production logs unless explicitly authorized.')

d.save(OUT)
