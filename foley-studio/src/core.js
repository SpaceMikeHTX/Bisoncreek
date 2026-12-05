export function formatTime(value, decimals = 0) {
  const raw = Math.max(0, Number(value) || 0);
  const seconds = decimals ? Math.round(raw * 10 ** decimals) / 10 ** decimals : raw;
  const minutes = Math.floor(seconds / 60);
  const remainder = decimals ? (seconds % 60).toFixed(decimals) : String(Math.floor(seconds % 60));
  return `${String(minutes).padStart(2, '0')}:${remainder.padStart(decimals ? 3 + decimals : 2, '0')}`;
}

export function validatePreset(preset) {
  if (!preset?.id || !preset.title || !preset.video || !Number.isFinite(preset.duration) || preset.duration <= 0 || !preset.cues?.length) throw new Error('Preset needs a title, video, duration, and cues.');
  let end = 0;
  const ids = new Set();
  for (const cue of preset.cues) {
    if (!cue.id || ids.has(cue.id) || !cue.title || !cue.instruction || !Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.start < end || cue.end <= cue.start || cue.end > preset.duration) throw new Error('Cues must have unique IDs, instructions, and non-overlapping times within the video.');
    ids.add(cue.id); end = cue.end;
  }
  return preset;
}

export class GroupSession {
  constructor(preset) { this.preset = validatePreset(preset); this.epoch = 0; this.accepted = new Map(); this.current = 0; this.draft = null; }
  invalidate() { return ++this.epoch; }
  valid(token) { return token === this.epoch; }
  get cue() { return this.preset.cues[this.current]; }
  get complete() { return this.accepted.size === this.preset.cues.length; }
  get next() { return this.preset.cues.findIndex(cue => !this.accepted.has(cue.id)); }
  setDraft(token, take) { if (!this.valid(token)) return false; this.draft = take; return true; }
  accept() { if (!this.draft) return false; this.accepted.set(this.cue.id, this.draft); this.draft = null; return true; }
  retry(index = this.current) { this.invalidate(); this.current = index; this.draft = null; }
  reset() { this.invalidate(); this.accepted.clear(); this.draft = null; this.current = 0; }
}

// Timestamped worklet frames are trimmed/padded into one exact cue duration.
export function placeSamples(chunks, startFrame, length) {
  const output = new Float32Array(length);
  for (const { frame, samples } of chunks) {
    const from = Math.max(0, startFrame - frame);
    const to = Math.min(samples.length, startFrame + length - frame);
    if (to > from) output.set(samples.subarray(from, to), frame + from - startFrame);
  }
  return output;
}

export function assembleTimeline(preset, accepted, sampleRate) {
  const output = new Float32Array(Math.ceil(preset.duration * sampleRate));
  for (const cue of preset.cues) {
    const take = accepted.get(cue.id);
    if (!take) continue;
    if (take.sampleRate !== sampleRate) throw new Error('Audio sample rate changed. Restart the app before using a different audio device.');
    const offset = Math.round(cue.start * sampleRate);
    output.set(take.samples.subarray(0, Math.min(Math.round((cue.end - cue.start) * sampleRate), output.length - offset)), offset);
  }
  return output;
}

export function microphoneMessage(error) {
  if (['NotAllowedError', 'SecurityError'].includes(error.name)) return 'Microphone access was blocked. In Chrome, open the site controls beside the address, allow Microphone, then try Check microphone again. Also check your operating system’s microphone privacy settings.';
  if (['NotFoundError', 'OverconstrainedError'].includes(error.name)) return 'No selected microphone was found. Connect your microphone, open Instructor setup, choose Default input, and try Check microphone again.';
  if (['NotReadableError', 'AbortError'].includes(error.name)) return 'The microphone could not start. Reconnect it, close other apps using it, and try Check microphone again.';
  return error.message || 'Recording failed. Reconnect the microphone and try Check microphone again. Accepted sounds are safe.';
}
