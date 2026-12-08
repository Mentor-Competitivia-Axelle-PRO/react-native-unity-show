from docx import Document
from docx.shared import Inches, Pt
from docx.enum.text import WD_BREAK
from docx.enum.style import WD_STYLE_TYPE

OUT = 'output/Isidore_Realtime_Lip_Sync_Backend_Integration.docx'
d = Document()
s = d.sections[0]
s.page_width, s.page_height = Inches(8.5), Inches(11)
s.top_margin = s.bottom_margin = Inches(.65)
s.left_margin = s.right_margin = Inches(.72)
styles = d.styles
styles['Normal'].font.name = 'Aptos'
styles['Normal'].font.size = Pt(9)
styles['Normal'].paragraph_format.space_after = Pt(5)
styles['Title'].font.name = 'Aptos Display'
styles['Title'].font.size = Pt(18)
styles['Title'].font.color.rgb = __import__('docx').shared.RGBColor(0,0,0)
for name in ('Heading 1','Heading 2'):
    styles[name].font.name = 'Aptos'
    styles[name].font.color.rgb = __import__('docx').shared.RGBColor(0,0,0)
    styles[name].font.size = Pt(11 if name == 'Heading 1' else 9.5)
    styles[name].paragraph_format.space_before = Pt(9)
    styles[name].paragraph_format.space_after = Pt(3)
code = styles.add_style('Code', WD_STYLE_TYPE.PARAGRAPH)
code.font.name = 'Menlo'
code.font.size = Pt(7.2)
code.paragraph_format.space_after = Pt(5)

def p(t, style=None): d.add_paragraph(t, style)
def h(t): d.add_heading(t, 1)
def c(t): p(t, 'Code')

d.add_paragraph('Isidore Realtime Lip Sync Backend Integration', 'Title')
p('Backend engineering guide  |  27 November 2026')
p('Recommended route: deliver each assistant utterance as a matched text and audio unit so the mobile app can queue it in Unity before playback. The working direct OpenAI implementation used completed text segments, synthesized each segment to mono PCM16 WAV, estimated word timepoints from the measured WAV duration, and sent one {format, base64, text, timepoints} payload to AvatarRoot.QueueAudio. It did not use WebRTC for output. This guide preserves that proven unit of delivery while allowing WebRTC microphone input and realtime output.')
h('The contract the working app used')
c('POST https://api.openai.com/v1/audio/speech\nAuthorization: Bearer <server key>\nContent-Type: application/json\n{"model":"gpt-4o-mini-tts","voice":"marin","input":"One moment while I get us started.","response_format":"wav"}')
p('The old client checked RIFF/WAVE, PCM format 1, one channel, 16 bits per sample, measured duration from the data chunk, estimated marks w0, w1, … from word lengths, and queued the exact synthesis input text with the WAV. Unity’s QueueAudio path builds a text viseme timeline before AudioSource.Play. This is why transcript and audio stayed paired even though estimated word marks were approximate.')
c('AvatarRoot.QueueAudio({\n  "format":"wav", "base64":"<complete RIFF PCM16 WAV>",\n  "text":"One moment while I get us started.",\n  "timepoints":[\n    {"markName":"w0","timeSeconds":0.00,"endTimeSeconds":0.16},\n    {"markName":"w1","timeSeconds":0.16,"endTimeSeconds":0.38}\n  ]\n})')
h('Recommended backend response unit')
p('Produce one complete RIFF WAV segment per spoken sentence or short phrase. The backend must use the exact text passed to speech generation, not an independently generated or later transcribed paraphrase. Compute word boundaries on the actual produced WAV when available; otherwise estimate them using its measured duration as the old app did. All timestamps are seconds from the first sample. Send the WAV, text, and marks together before Unity begins playback.')
c('{"format":"wav","base64":"<complete RIFF PCM16 mono WAV>",\n "text":"Hello David.","expression":"friendly",\n "timepoints":[\n   {"markName":"w0","timeSeconds":0.00,"endTimeSeconds":0.28},\n   {"markName":"w1","timeSeconds":0.28,"endTimeSeconds":0.75}\n ]}')
p('This is the existing QueueAudio payload shape. The values above illustrate the structure rather than measured timings. The current WebRTC PCM path has no paired sentence text when playback begins, so the mobile app must add a handler for the segment event on page 2.')

d.add_page_break()
h('Realtime delivery over WebRTC')
p('Keep POST /v1/avatar/realtime/calls for authenticated SDP exchange. The request already carries sdp, scenario, controls, save_transcript, and avatar_cues. Return application/sdp and X-Session-Id. The microphone remains a WebRTC audio track. Keep the microphone on the WebRTC uplink. Deliver each completed assistant sentence WAV and its exact synthesis text as one ordered data-channel segment event. Disable duplicate assistant playout on the remote audio track.')
c('POST /v1/avatar/realtime/calls\nAuthorization: Bearer <VOICE_SERVICE_TOKEN>\nContent-Type: application/json\nAccept: application/sdp\n{"sdp":"v=0\\r\\n...","scenario":{"scenario_id":"executive-communication-coaching",\n "title":"Executive communication coaching","version":"draft-1",\n "counterpart_role":"an executive communication coach","objective":"practise clear communication",\n "context":"Coach the learner..."},\n "controls":{"vad_threshold":0.5,"silence_ms":700,"pressure":"medium","pulse":"balanced"},\n "save_transcript":false,"avatar_cues":true}')
p('Recommended event: avatar.audio_segment, with response_id, segment_id, index, and a payload containing the existing QueueAudio fields: format=wav, base64 of complete RIFF PCM16 mono WAV, exact synthesis text, expression, and timepoints. The app must assemble any transport chunks before calling QueueAudio; a bare remote WebRTC track cannot carry this exact text/audio unit. This event and its app handler are proposed, not implemented in the current app.')
c('{"type":"avatar.audio_segment","response_id":"resp_7",\n "segment_id":"seg_7_0","index":0,\n "payload":{"format":"wav","base64":"<complete RIFF PCM16 WAV>",\n "text":"Hello David.","expression":"friendly",\n "timepoints":[{"markName":"w0","timeSeconds":0.00,"endTimeSeconds":0.28},\n {"markName":"w1","timeSeconds":0.28,"endTimeSeconds":0.75}]},\n "alignment":"estimated","is_final":false}')
p('The mark values are illustrative. Deliver each segment as soon as its WAV is synthesized, in index order. Large WAVs can use chunked transfer or an authenticated URL; assemble the complete WAV before QueueAudio. This retains sentence-level latency but reproduces the previously working output semantics.')
h('Ordering and interruption rules')
p('The app must validate each segment and pass its payload to Unity AvatarRoot.QueueAudio before playback. It must not play the same assistant audio from the WebRTC remote track, and should disable the current remote-PCM lip-sync path for this mode. On response.done, finish the queued segments. On interruption or cancellation, discard remaining segments and reset Unity immediately. Unique response IDs prevent stale audio from leaking into a new turn. The current app does not yet implement this data-channel handler; backend changes alone will not restore the old result.')
h('Acceptance checks')
p('Compare against the old path: payload.text exactly equals the text used for synthesis; WAV is RIFF PCM16 mono; duration measured from its data chunk covers all ordered word marks; QueueAudio is called before AudioSource.Play; one audio source is audible. Test two consecutive sentences, slow delivery, duplicate event, and mid-reply interruption. Log response_id, segment_id, index, text hash, frame count, mark count, and playback start. This is the most reliable route to reproduce the old text-driven result, but cannot guarantee phoneme-perfect movement: old marks were estimates, and Unity viseme mapping and true audio alignment still determine precision.')

d.save(OUT)
print(OUT)
