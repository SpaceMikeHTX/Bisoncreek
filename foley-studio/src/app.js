import { presets } from './presets.js';
import { GroupSession, validatePreset, microphoneMessage, formatTime } from './core.js';
import { MicrophoneCapture, VideoEngine } from './media.js';

const $ = id => document.getElementById(id);
const icons = {
  studio: '<path d="M5 9h3l5-4v22l-5-4H5zM19 10c4 3 4 9 0 12m5-17c8 6 8 16 0 22"/>',
  steps: '<path d="M9 4c-4 0-5 8-3 11l5 2c3-3 4-12-2-13zM6 20l5 2-1 5-5-2zm18-8c4 0 5 8 3 11l-5 2c-3-3-4-12 2-13zM22 28l5-2 1 4-5 2z"/>',
  door: '<path d="M6 28V5h20v23M10 28V8l12-3v23zm8-11h1M4 28h24"/>',
  paper: '<path d="M8 4h12l6 6v18H8zM20 4v7h6M12 16h10m-10 5h7"/>',
  keys: '<circle cx="11" cy="10" r="6"/><path d="m15 15 12 12m-6-6 3-3m0 6 3-3M8 9l1-1"/>',
  done: '<path d="m6 17 7 7L27 8"/>',
};
const icon = name => `<svg viewBox="0 0 34 34" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${icons[name] || icons.studio}</svg>`;
const timecode = formatTime;

export const studio = {
  session: new GroupSession(presets[0]), view: 'landing', phase: 'setup', mode: 'foley', section: null, selectedCue: 0, scrub: null, mediaState: 'loading', mediaError: '', paused: false, capture: null, captureActive: false, checkTimer: null, checking: false, deviceId: '', volume: .8,
  engine: new VideoEngine($('video'), time => {
    $('time-label').innerHTML = `${timecode(time)} <span>/ ${timecode(studio.session.preset.duration)}</span>`;
    $('playhead').style.left = `${Math.min(100, time / studio.session.preset.duration * 100)}%`;
    updateReviewTime(time);
  }, paused => { studio.paused = paused; render(); })
};

function notice(message = '', success = false) { $('notice').textContent = message; $('notice').hidden = !message; $('notice').classList.toggle('success', success); }
function releaseCapture() { clearTimeout(studio.checkTimer); studio.capture?.close(); studio.capture = null; studio.captureActive = false; studio.checking = false; $('level-meter').value = 0; }
function cleanup() { studio.scrub = null; studio.session.invalidate(); studio.engine.stop(); releaseCapture(); studio.paused = false; }
function setPhase(phase) { studio.phase = phase; render(); }
function safe(token, fn) { if (studio.session.valid(token)) fn(); }
function recover(error, token = studio.session.epoch) {
  if (!studio.session.valid(token)) return;
  cleanup(); studio.session.draft = null; setPhase(studio.phase === 'setup' ? 'setup' : 'prep'); notice(microphoneMessage(error));
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function render() {
  const s = studio, { cue, preset } = s.session, phase = s.phase;
  const busy = ['preview', 'acquiring', 'countdown', 'recording', 'processing', 'review', 'final'].includes(phase) || s.checking;
  const isSetup = phase === 'setup', complete = phase === 'complete';
  const inActivity = s.view === 'activity';
  const capturing = phase === 'recording' && s.captureActive;
  document.body.dataset.view = s.view;
  document.body.dataset.phase = phase;
  document.body.dataset.recording = String(capturing);
  document.body.dataset.mode = s.mode;
  $('landing-screen').hidden = inActivity;
  $('activity-screen').hidden = !inActivity;
  for (const id of ['header-preset', 'setup-button', 'reset-divider', 'reset-button']) $(id).hidden = !inActivity;
  $('home-button').disabled = busy || s.mode === 'original';
  $('landing-setup-button').disabled = busy || (!isSetup && !complete);
  $('complete-reset-button').hidden = !complete;
  $('cue-number').textContent = isSetup ? '00' : complete || phase === 'final' ? String(preset.cues.length).padStart(2, '0') : String(s.session.current + 1).padStart(2, '0');
  $('setup-button').disabled = busy || (!isSetup && !complete);
  $('primary-button').disabled = s.mediaState !== 'ready' || s.checking || ['acquiring', 'countdown', 'recording', 'processing', 'preview', 'review', 'final'].includes(phase);
  $('secondary-button').hidden = !['prep', 'ready', 'review'].includes(phase);
  $('secondary-button').disabled = busy || s.mediaState !== 'ready';
  $('retry-button').hidden = !['ready', 'review'].includes(phase);
  $('retry-button').disabled = phase !== 'ready';
  $('return-button').hidden = phase !== 'prep' || !s.session.complete;
  $('stop-button').disabled = !busy && !s.session.draft;
  $('pause-button').disabled = !['preview', 'review', 'final'].includes(phase) || $('reset-dialog').open;
  $('pause-button').textContent = s.paused ? '▶ Resume' : 'Ⅱ Pause';
  $('mic-check').disabled = busy && !s.checking;
  $('mic-check').textContent = s.checking ? 'Finish check' : 'Check microphone';
  $('countdown').hidden = phase !== 'countdown'; $('recording-badge').hidden = !capturing;
  $('video-badge').hidden = ['recording', 'countdown'].includes(phase);
  $('mic-dot').classList.toggle('live', !!s.capture?.stream);
  $('mic-state').textContent = s.capture?.stream ? (capturing ? 'Recording microphone' : s.checking ? 'Checking microphone' : 'Microphone armed') : 'Microphone idle';
  $('mic-help').textContent = s.capture?.stream ? 'Live input · never played through speakers' : 'Capture is off. Use Check microphone to test.';
  const stage = ({ preview: 0, prep: 1, acquiring: 1, countdown: 1, recording: 2, processing: 2, ready: 3, review: 3, complete: 4, final: 4 })[phase];
  ['stage-watch', 'stage-ready', 'stage-create', 'stage-play'].forEach((id, index) => {
    $(id).classList.toggle('active', index === stage);
    $(id).classList.toggle('stage-done', index < stage);
    if (index === stage) $(id).setAttribute('aria-current', 'step'); else $(id).removeAttribute('aria-current');
  });
  $('phase-label').textContent = isSetup ? 'BEFORE THE FIRST TAKE' : complete || phase === 'final' ? 'ALL SOUNDS ACCEPTED' : `SOUND ${s.session.current + 1} OF ${preset.cues.length} / ${s.paused ? 'PAUSED' : ({ preview: 'PREVIEW', prep: 'GET READY', acquiring: 'CONNECTING', countdown: 'STAND BY', recording: capturing ? 'RECORDING' : 'STARTING', processing: 'FINISHING', ready: 'YOUR TAKE', review: 'REVIEW' }[phase] || 'GET READY')}`;
  $('cue-duration').textContent = isSetup || complete || phase === 'final' ? `${preset.cues.length} SOUNDS` : `${(cue.end - cue.start).toFixed(1)} SEC`;
  $('direction-icon').innerHTML = icon(complete ? 'done' : isSetup || phase === 'final' ? 'studio' : cue.icon);
  const titles = { setup: 'Every sound\nstarts here.', preview: 'Watch the action.', prep: cue.title, acquiring: 'Connecting\nyour mic…', countdown: 'Stand by\nfor sound.', recording: 'Make your sound!', processing: 'Finishing\nyour take…', ready: 'That’s your take.', review: 'Listen to\nyour sound.', complete: 'Your soundtrack is ready', final: 'Your soundtrack.\nOn screen.' };
  $('instruction-title').innerText = titles[phase] || cue.title;
  const instructions = { setup: 'Watch a short scene, record each sound, then hear your work come together.', preview: 'Watch this section without sound. Then get your props ready.', prep: cue.instruction, acquiring: 'Allow microphone access if your browser asks. The countdown starts when your input is ready.', countdown: 'Watch the countdown, then match your sound to the action on screen.', recording: cue.instruction, processing: 'Saving this take in memory and releasing the microphone.', ready: 'Play it back with the picture. Keep it, or give this sound another try.', review: 'Your recording is playing with this section. The microphone is off.', complete: 'Every sound is in place. Play the whole film, or select a sound below the screen to redo it.', final: 'Listen to all your sounds in the full film. The microphone is off.' };
  $('instruction').textContent = instructions[phase];
  $('props-label').textContent = isSetup ? 'ON YOUR PROP TABLE' : complete || phase === 'final' ? 'MADE BY THIS GROUP' : 'TRY THESE PROPS';
  $('props').textContent = isSetup ? 'Gather the suggested everyday props for this film.' : complete || phase === 'final' ? `${preset.cues.length} small sounds. One original soundtrack.` : cue.props || 'Use any everyday object that sounds right.';
  const take = s.session.draft;
  $('take-status').textContent = take ? (take.low ? 'Very quiet input. Review before accepting; quiet effects are welcome.' : take.clipped ? 'Some audio clipped. Review it; move the prop away from the mic if needed.' : 'Take ready. Microphone released.') : s.session.accepted.has(cue.id) && !complete && !isSetup && phase !== 'final' ? 'Your accepted take stays safe until you accept a replacement.' : '';
  $('take-status').classList.toggle('warning', !!take && (take.low || take.clipped));
  $('primary-button').innerHTML = ({ setup: 'Start activity <span>→</span>', prep: '● &nbsp; Record this sound <span>→</span>', ready: 'Accept & Continue <span>✓</span>', complete: 'Replay the film <span>↺</span>', preview: 'Watching the section…', acquiring: 'Waiting for microphone…', countdown: 'Get ready…', recording: capturing ? 'Recording in progress…' : 'Starting the take…', processing: 'Finishing…', review: 'Accept & Continue <span>✓</span>', final: 'Playing your soundtrack…' })[phase];
  $('primary-button').classList.toggle('record-action', phase === 'prep' || capturing);
  $('secondary-button').textContent = phase === 'ready' ? '▶ Review this take' : phase === 'review' ? 'Review playing…' : '↻ Watch section again';
  $('control-hint').textContent = phase === 'recording' ? 'Stop discards this take. Accepted sounds stay safe.' : phase === 'countdown' ? 'Stop cancels the countdown.' : phase === 'final' ? 'Original soundtrack muted. Enjoy your Foley.' : phase === 'ready' ? 'Want another take? Choose Retry this sound.' : s.paused ? 'Playback paused. Resume when ready.' : isSetup ? 'Ready when you are.' : 'Stop returns to preparation. Accepted sounds stay safe.';
  $('screen-status').textContent = capturing ? 'MICROPHONE / RECORDING' : phase === 'review' || phase === 'final' ? 'YOUR RECORDED SOUND' : 'SILENT ORIGINAL';
  if (s.mediaState === 'loading') $('screen-status').textContent = 'LOADING LOCAL VIDEO';
  if (s.mediaState === 'error') $('screen-status').textContent = 'VIDEO UNAVAILABLE';
  $('media-error').hidden = s.mediaState !== 'error';
  $('media-error-message').textContent = s.mediaError;
  $('video-badge').textContent = preset.id === 'little-departure' ? 'ORIGINAL PLACEHOLDER / SILENT' : 'LOCAL EDIT / ORIGINAL AUDIO MUTED';
  $('audio-label').textContent = phase === 'review' || phase === 'final' ? 'Your effects · original muted' : 'Original audio muted';
  if (modeLocked()) $('control-hint').textContent += ' Stop before switching modes.';
  if (phase === 'final' || complete) {
    $('screen-status').textContent = phase === 'final' ? 'YOUR VERSION / PLAYBACK' : 'YOUR VERSION / READY';
    $('primary-button').innerHTML = '▶ Play Your Version';
    $('primary-button').disabled = s.mediaState !== 'ready';
    $('instruction').textContent = 'Replay your film, scrub the timeline, or choose a cue or section below. Accepted sound cards let you record a replacement.';
    $('control-hint').textContent = 'Movie audio plays between cues. Your sounds replace each cue window.';
    $('video-badge').textContent = 'YOUR VERSION';
    $('audio-label').textContent = 'Movie + student effects';
  }
  renderReview();
  $('accepted-count').textContent = `${s.session.accepted.size} of ${preset.cues.length} sounds accepted`;
  const list = $('cue-list'); list.replaceChildren();
  preset.cues.forEach((c, i) => {
    const accepted = s.session.accepted.has(c.id), current = !isSetup && !complete && phase !== 'final' && i === s.session.current;
    const button = document.createElement('button'); button.className = `cue-card${current ? ' current' : ''}${accepted ? ' accepted' : ''}`;
    button.disabled = busy || isSetup || !accepted || s.mediaState !== 'ready';
    button.setAttribute('aria-label', `${i + 1}. ${c.title}${accepted ? ', accepted. Retry this sound' : ', not recorded'}`);
    if (current) button.setAttribute('aria-current', 'step');
    button.innerHTML = `<span class="cue-index">${String(i + 1).padStart(2, '0')}</span><span class="cue-icon">${icon(accepted ? 'done' : c.icon)}</span><b></b><span class="cue-state"></span>`;
    button.querySelector('b').textContent = c.title; button.querySelector('.cue-state').textContent = accepted ? '✓ Accepted · retry' : current ? 'Current sound' : `${timecode(c.start, 1)} – ${timecode(c.end, 1)}`;
    button.onclick = () => retry(i); list.append(button);
  });
  $('timeline-cues').replaceChildren(...preset.cues.map(c => { const el = document.createElement('span'); el.className = 'timeline-cue' + (s.session.accepted.has(c.id) ? ' accepted' : ''); el.style.left = `${c.start / preset.duration * 100}%`; el.style.width = `${(c.end - c.start) / preset.duration * 100}%`; return el; }));
}

async function play(kind) {
  if (studio.checking || studio.mediaState !== 'ready') return;
  if (kind === 'final') return playVersion(0, studio.session.preset.duration);
  cleanup(); notice(); const token = studio.session.epoch, cue = studio.session.cue;
  const isFinal = kind === 'final', isReview = kind === 'review';
  setPhase(kind);
  try {
    await studio.engine.unlock(); if (!studio.session.valid(token)) return;
    const take = isReview ? studio.session.draft || studio.session.accepted.get(cue.id) : null;
    const samples = take?.samples;
    await studio.engine.start({ start: isFinal ? 0 : cue.start, end: isFinal ? studio.session.preset.duration : cue.end, samples, sampleRate: studio.engine.context.sampleRate, audioStart: isFinal ? 0 : cue.start,
      onEnd: () => safe(token, () => { studio.paused = false; setPhase(isFinal ? 'complete' : isReview ? 'ready' : 'prep'); }),
      onError: error => safe(token, () => { setPhase(isFinal ? 'complete' : 'prep'); notice(error.message); }) });
  } catch (error) { safe(token, () => { studio.engine.stop(); setPhase(isFinal ? 'complete' : 'prep'); notice(error.message); }); }
}

function reviewVisible() { return studio.mode === 'original' || ['complete', 'final'].includes(studio.phase); }
function modeLocked() { return studio.checking || ['acquiring', 'countdown', 'recording', 'processing'].includes(studio.phase); }
function updateReviewTime(time) {
  const duration = Number.isFinite($('video').duration) ? $('video').duration : studio.session.preset.duration;
  $('review-seek').max = duration;
  if (!studio.scrub) $('review-seek').value = Math.min(duration, time);
  const shown = studio.scrub ? Number($('review-seek').value) : time;
  $('review-time').textContent = `${timecode(shown, 1)} / ${timecode(duration, 1)}`;
  $('review-seek').setAttribute('aria-valuetext', `${timecode(shown, 1)} of ${timecode(duration, 1)}`);
}
function renderReview() {
  const s = studio, original = s.mode === 'original', visible = reviewVisible(), locked = modeLocked(), p = s.session.preset;
  $('review-controls').hidden = !visible; $('original-heading').hidden = !original;
  $('section-controls').hidden = original;
  $('review-cue-track').hidden = original;
  $('effects-volume-label').hidden = original; $('effects-mute').hidden = original;
  $('review-mode-label').textContent = original ? 'ORIGINAL FILM' : 'YOUR VERSION';
  $('complete-original').hidden = !s.session.complete;
  $('complete-original').disabled = locked || s.mediaState !== 'ready'; $('landing-original').disabled = locked || s.mediaState !== 'ready';
  $('mode-switch-help').hidden = !locked || !s.session.complete;
  $('setup-button').disabled ||= original;
  const running = !!s.engine.job && !s.engine.paused && !$('video').paused;
  $('review-play').textContent = running ? 'Ⅱ Pause' : original ? '▶ Play Original' : '▶ Play Your Version';
  for (const id of ['review-play', 'review-restart', 'review-seek']) $(id).disabled = s.mediaState !== 'ready' || $('reset-dialog').open;
  if (original) {
    $('screen-status').textContent = 'ORIGINAL FILM / MICROPHONE OFF';
    $('audio-label').textContent = 'Original soundtrack';
    $('control-hint').textContent = 'Watch the original film. Microphone off; your recordings are preserved.';
    $('pause-button').disabled = !s.engine.job || $('reset-dialog').open;
    $('stop-button').disabled = !s.engine.job;
  }
  $('movie-volume').value = Math.round(s.engine.movieVolume * 100);
  $('effects-volume').value = Math.round(s.volume * 100);
  $('movie-mute').textContent = s.engine.movieMuted ? 'Unmute movie' : 'Mute movie';
  $('movie-mute').setAttribute('aria-pressed', String(s.engine.movieMuted));
  $('effects-mute').textContent = s.engine.effectsMuted ? 'Unmute effects' : 'Mute effects';
  $('effects-mute').setAttribute('aria-pressed', String(s.engine.effectsMuted));
  // Keep these buttons in the DOM during pause/scrub so keyboard focus survives.
  if ($('review-markers').dataset.preset !== p.id) {
    $('review-markers').dataset.preset = p.id;
    $('review-markers').replaceChildren(...p.cues.map((cue, index) => {
      const button = document.createElement('button'); button.className = 'cue-marker';
      button.innerHTML = `<span>${timecode(cue.start, 1)}</span><b></b>`;
      button.querySelector('b').textContent = cue.title;
      button.onclick = () => { s.selectedCue = index; renderReview(); };
      return button;
    }));
    $('review-cue-track').replaceChildren(...p.cues.map((cue, index) => {
      const mark = document.createElement('span'); mark.style.left = `${cue.start / p.duration * 100}%`; mark.style.width = `${(cue.end - cue.start) / p.duration * 100}%`;
      const label = document.createElement('b'); label.textContent = index + 1; mark.append(label); return mark;
    }));
  }
  [...$('review-markers').children].forEach((button, index) => { button.setAttribute('aria-pressed', String(index === s.selectedCue)); });
  const cue = p.cues[s.selectedCue];
  $('selected-cue-label').textContent = `${cue.title} · ${timecode(cue.start, 1)}–${timecode(cue.end, 1)}`;
  const duration = Number.isFinite($('video').duration) ? $('video').duration : p.duration;
  const section = s.section || { start: 0, end: duration };
  const valid = section.start >= 0 && section.end > section.start && section.end <= duration;
  $('section-start').textContent = timecode(section.start, 1); $('section-end').textContent = timecode(section.end, 1);
  $('play-section').disabled = !valid;
  $('section-status').textContent = !valid ? 'Set End later than Start, within the video.' : s.section ? 'Section selected. Plays once, then pauses at End.' : 'Full-video playback. Set Start and End at the current playhead.';
  updateReviewTime($('video').currentTime);
}

async function startReview(mode, start, end) {
  if (modeLocked() || studio.mediaState !== 'ready') return;
  cleanup(); notice(); const token = studio.session.epoch;
  if (mode === 'student') setPhase('final'); else render();
  try {
    await studio.engine.unlock(); if (!studio.session.valid(token)) return;
    const p = studio.session.preset;
    end = Math.min(end, $('video').duration); start = Math.max(0, Math.min(start, end));
    const takes = mode === 'student' ? p.cues.filter(c => studio.session.accepted.has(c.id)).map(c => ({ start: c.start, end: c.end, take: studio.session.accepted.get(c.id) })) : [];
    await studio.engine.start({ start, end, mode, cues: p.cues, takes,
      onEnd: () => safe(token, () => { studio.paused = false; if (mode === 'student') setPhase('complete'); else render(); }),
      onError: error => safe(token, () => { if (mode === 'student') setPhase('complete'); else render(); notice(error.message); }) });
    if (studio.session.valid(token)) render();
  } catch (error) { safe(token, () => { studio.engine.stop(); if (mode === 'student') setPhase('complete'); else render(); notice(error.message); }); }
}
function playVersion(start, end) { return startReview('student', start, end); }
async function watchOriginal() {
  if (modeLocked()) { notice('Stop the countdown or recording before switching modes.'); return; }
  if (studio.mode === 'original') return;
  studio.originalReturn = { view: studio.view, phase: ({ preview: 'prep', review: 'ready', final: 'complete' })[studio.phase] || studio.phase, time: $('video').currentTime };
  cleanup(); studio.mode = 'original'; studio.view = 'activity'; render();
  await startReview('original', 0, studio.session.preset.duration);
}
$('landing-original').onclick = watchOriginal;
$('complete-original').onclick = watchOriginal;
$('back-foley').onclick = async () => {
  if (modeLocked()) { notice('Stop the countdown or recording before switching modes.'); return; }
  const previous = studio.originalReturn; cleanup(); studio.mode = 'foley'; studio.view = previous?.view || 'activity'; studio.phase = previous?.phase || 'setup'; studio.originalReturn = null; render();
  try { await studio.engine.seek(previous?.time || 0); } catch (error) { notice(error.message); }
};
async function toggleReview() {
  if (studio.scrub) return;
  const engine = studio.engine;
  try {
    if (engine.job) { if (engine.paused) await engine.resume(); else engine.pause(); render(); return; }
    const selected = studio.section;
    const section = studio.mode === 'original' || !selected || selected.end <= selected.start ? null : selected;
    const end = section?.end ?? studio.session.preset.duration;
    const position = $('video').currentTime;
    await startReview(studio.mode === 'original' ? 'original' : 'student', position >= end - .01 ? section?.start || 0 : position, end);
  } catch (error) { engine.fail(error); notice(error.message); }
}
$('review-play').onclick = toggleReview;
$('review-restart').onclick = () => startReview(studio.mode === 'original' ? 'original' : 'student', 0, studio.session.preset.duration);
$('replay-cue').onclick = () => { const c = studio.session.preset.cues[studio.selectedCue]; playVersion(c.start, c.end); };
for (const [id, edge] of [['set-section-start', 'start'], ['set-section-end', 'end']]) $(id).onclick = () => {
  studio.section ||= { start: 0, end: $('video').duration };
  studio.section[edge] = Math.max(0, Math.min($('video').currentTime, $('video').duration)); renderReview();
};
$('play-section').onclick = () => { const section = studio.section || { start: 0, end: $('video').duration }; if (section.end > section.start && section.start >= 0 && section.end <= $('video').duration) playVersion(section.start, section.end); };
$('clear-section').onclick = () => { studio.section = null; if (studio.engine.job?.mode === 'student') { studio.engine.job.end = studio.session.preset.duration; if (!studio.engine.paused) studio.engine.schedule(); } renderReview(); };
$('movie-volume').oninput = () => { studio.engine.setMovieVolume(Number($('movie-volume').value) / 100); };
$('effects-volume').oninput = () => { studio.volume = Number($('effects-volume').value) / 100; studio.engine.setVolume(studio.volume); };
$('movie-mute').onclick = () => { studio.engine.setMovieMuted(!studio.engine.movieMuted); renderReview(); };
$('effects-mute').onclick = () => { studio.engine.setEffectsMuted(!studio.engine.effectsMuted); renderReview(); };
$('fullscreen-button').onclick = async () => { try { if (document.fullscreenElement) await document.exitFullscreen(); else await $('player-frame').requestFullscreen(); } catch { notice('Fullscreen is unavailable in this browser. You can still watch in the studio.'); } };
function beginScrub() {
  if (studio.scrub || !reviewVisible()) return;
  studio.scrub = { token: studio.session.epoch, running: !!studio.engine.job && !studio.engine.paused && !$('video').paused };
  studio.engine.pause(); studio.engine.silence();
}
async function finishScrub() {
  const scrub = studio.scrub; if (!scrub || scrub.finishing) return;
  scrub.finishing = true; const position = Number($('review-seek').value);
  try {
    // Scrubbing leaves a one-shot section; it never changes its saved endpoints.
    if (studio.engine.job && (position >= studio.engine.job.end || position < studio.engine.job.start)) studio.engine.job.end = studio.session.preset.duration;
    await studio.engine.seekPlayback(position, scrub.running);
  } catch (error) { if (studio.scrub === scrub && studio.session.valid(scrub.token)) notice(error.message); }
  if (studio.scrub !== scrub || !studio.session.valid(scrub.token)) return;
  studio.scrub = null; renderReview();
}
$('review-seek').addEventListener('pointerdown', beginScrub);
$('review-seek').addEventListener('input', () => { beginScrub(); updateReviewTime(Number($('review-seek').value)); });
$('review-seek').addEventListener('change', finishScrub);
$('review-seek').addEventListener('pointerup', finishScrub);
$('review-seek').addEventListener('pointercancel', finishScrub);
$('review-seek').addEventListener('keydown', event => {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) return;
  event.preventDefault(); beginScrub();
  const input = $('review-seek'), duration = Number(input.max), step = event.shiftKey || event.key.startsWith('Page') ? 5 : 1;
  const direction = ['ArrowLeft', 'ArrowDown', 'PageDown'].includes(event.key) ? -1 : 1;
  input.value = event.key === 'Home' ? 0 : event.key === 'End' ? duration : Math.max(0, Math.min(duration, Number(input.value) + step * direction));
  updateReviewTime(Number(input.value));
});
$('review-seek').addEventListener('keyup', finishScrub);
$('review-seek').addEventListener('blur', finishScrub);

function stop() {
  const wasSetup = studio.phase === 'setup';
  const original = studio.mode === 'original';
  const completed = ['complete', 'final'].includes(studio.phase);
  if (original) { cleanup(); render(); notice('Original playback stopped. Your Foley session is preserved.', true); return; }
  cleanup(); studio.session.draft = null; setPhase(wasSetup ? 'setup' : completed ? 'complete' : 'prep');
  notice(original || completed ? 'Playback stopped. Accepted sounds and section settings are safe.' : wasSetup ? 'Microphone check stopped. Capture is off.' : 'Stopped. The unfinished take was discarded. Accepted sounds are safe.', true);
}
function retry(index) { cleanup(); studio.session.retry(index); notice(); setPhase('prep'); studio.engine.seek(studio.session.cue.start).catch(error => notice(error.message)); }

async function openCapture(token) {
  const context = await studio.engine.unlock(); if (!studio.session.valid(token)) return null;
  const capture = new MicrophoneCapture(context, ({ rms }) => {
    if (!studio.session.valid(token)) return;
    $('level-meter').value = Math.min(1, Math.max(0, (20 * Math.log10(rms || .000001) + 60) / 60));
    if (studio.checking) { studio.checkPeak = Math.max(studio.checkPeak || 0, rms); $('mic-help').textContent = rms > .003 ? 'Input detected. Make a sound with your prop.' : 'Very quiet input. Try your prop closer to the microphone.'; }
  }, error => recover(error, token));
  studio.capture = capture;
  await capture.open(studio.deviceId);
  if (!studio.session.valid(token) || capture.closed) { capture.close(); return null; }
  render(); return capture;
}

async function record() {
  if (studio.phase !== 'prep' || studio.checking || studio.mediaState !== 'ready') return;
  cleanup(); notice(); setPhase('acquiring'); const token = studio.session.epoch, cue = studio.session.cue;
  try {
    const capture = await openCapture(token); if (!capture) return;
    if (!await studio.engine.seek(cue.start) || !studio.session.valid(token)) return;
    setPhase('countdown');
    for (let n = 3; n > 0; n--) { if (!studio.session.valid(token)) return; $('count-number').textContent = n; await delay(1000); }
    if (!studio.session.valid(token)) return;
    setPhase('recording');
    await studio.engine.start({ start: cue.start, end: cue.end, recording: true,
      onStart: (audioTime, videoTime) => { if (studio.session.valid(token)) { capture.record(token, audioTime - (videoTime - cue.start), cue.end - cue.start); studio.captureActive = true; render(); } },
      onEnd: async () => {
        if (!studio.session.valid(token)) return;
        studio.captureActive = false; setPhase('processing');
        try {
          const result = await capture.finish(token); if (!studio.session.valid(token)) return;
          releaseCapture();
          if (result.captured < result.samples.length * .9) throw new Error('Too little microphone audio arrived to finish this take. Reconnect your microphone, run Check microphone, and retry this sound.');
          let energy = 0, peak = 0; for (const value of result.samples) { energy += value * value; peak = Math.max(peak, Math.abs(value)); }
          studio.session.setDraft(token, { samples: result.samples, sampleRate: studio.engine.context.sampleRate, low: Math.sqrt(energy / result.samples.length) < .003, clipped: peak >= .99 });
          setPhase('ready');
        } catch (error) { recover(error, token); }
      }, onError: error => recover(error, token) });
  } catch (error) { recover(error, token); }
}

async function checkMic() {
  if (studio.checking) { const low = (studio.checkPeak || 0) < .003; cleanup(); render(); notice(low ? 'Very quiet input. Check the chosen microphone and move the prop closer. Quiet effects can still be recorded.' : 'Microphone check complete. Input detected; capture is now off.', !low); return; }
  if (!['setup', 'prep', 'ready', 'complete'].includes(studio.phase)) return;
  cleanup(); notice(); studio.checking = true; studio.checkPeak = 0; render(); const token = studio.session.epoch;
  try { const capture = await openCapture(token); if (!capture) return; await populateDevices(); if (!studio.session.valid(token)) return; studio.checkTimer = setTimeout(() => { if (studio.session.valid(token) && studio.checking) checkMic(); }, 8000); }
  catch (error) { recover(error, token); }
}

async function populateDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) return;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices(); const options = [new Option('Default input', '')];
    devices.filter(d => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default').forEach((d, i) => options.push(new Option(d.label || `Microphone ${i + 1}`, d.deviceId)));
    $('input-select').replaceChildren(...options); $('input-select').value = studio.deviceId;
  } catch { /* Default input remains available when labels are restricted. */ }
}
function loadPreset(preset) {
  validatePreset(preset); studio.mediaState = 'loading'; studio.mediaError = '';
  if (!studio.engine.originalSource) { $('video').muted = true; $('video').volume = 0; }
  $('video').src = preset.video; $('video').poster = preset.poster || ''; $('video').load();
  $('video').setAttribute('aria-label', preset.title);
  $('preset-title').textContent = preset.title; $('preset-subtitle').textContent = preset.subtitle; $('preset-credit').textContent = preset.credit;
  $('time-label').innerHTML = `00:00 <span>/ ${timecode(preset.duration)}</span>`;
  $('cue-list').style.setProperty('--cue-count', preset.cues.length);
  renderPresetNotes(preset);
}
function mediaFailure(message) {
  cleanup(); studio.session.draft = null; studio.mediaState = 'error'; studio.mediaError = message;
  setPhase(studio.phase === 'setup' ? 'setup' : 'prep'); notice(message);
}
$('video').addEventListener('loadedmetadata', () => {
  const video = $('video'), expected = studio.session.preset.expectedMedia;
  if (expected && (Math.abs(video.duration - expected.duration) > expected.tolerance || video.videoWidth !== expected.width || video.videoHeight !== expected.height)) {
    mediaFailure(`This video does not match the supplied edit. Expected about ${expected.duration} seconds at ${expected.width}×${expected.height}. Put the exact, untrimmed MP4 at ${studio.session.preset.video}, then retry video load.`); return;
  }
  studio.mediaState = 'ready'; studio.mediaError = ''; render();
});
$('video').addEventListener('error', () => {
  mediaFailure('The film could not load. Select Retry video load. If the problem continues, open Foley Studio in desktop Chrome.');
});
$('reload-media').onclick = () => { notice(); loadPreset(studio.session.preset); render(); };
function renderPresetNotes(preset) {
  $('preset-cue-notes').replaceChildren(...preset.cues.map(cue => {
    const row = document.createElement('li');
    const parts = [`${cue.title} / ${timecode(cue.start, 1)} – ${timecode(cue.end, 1)}`, cue.action];
    if (cue.performanceTarget !== undefined) parts.push(`Strongest accent around source-video ${timecode(cue.performanceTarget, 1)}.`);
    if (cue.instructorNote) parts.push(cue.instructorNote);
    row.textContent = parts.filter(Boolean).join(' '); return row;
  }));
}

$('primary-button').onclick = () => {
  const phase = studio.phase;
  if (studio.checking) return;
  if (phase === 'setup') play('preview');
  if (phase === 'prep') record();
  if (phase === 'ready' && studio.session.accept()) {
    cleanup(); notice();
    if (studio.session.complete) { setPhase('complete'); play('final'); }
    else { studio.session.current = studio.session.next; play('preview'); }
  }
  if (phase === 'complete') play('final');
};
$('secondary-button').onclick = () => { if (studio.phase === 'ready') play('review'); else if (studio.phase === 'prep') play('preview'); };
$('stop-button').onclick = stop;
$('retry-button').onclick = () => { if (studio.phase === 'ready') retry(studio.session.current); };
$('return-button').onclick = () => { if (studio.phase === 'prep' && studio.session.complete) setPhase('complete'); };
$('pause-button').onclick = async () => { try { if (studio.paused) await studio.engine.resume(); else studio.engine.pause(); } catch (error) { studio.engine.fail(error); } };
$('mic-check').onclick = checkMic;
function openSetup() { $('preset-select').value = studio.session.preset.id; $('preset-credit').textContent = studio.session.preset.credit; renderPresetNotes(studio.session.preset); $('input-select').value = studio.deviceId; $('volume').value = Math.round(studio.volume * 100); $('volume-value').textContent = `${$('volume').value}%`; $('setup-dialog').showModal(); }
$('setup-button').onclick = openSetup;
$('landing-setup-button').onclick = openSetup;
$('close-setup').onclick = () => $('setup-dialog').close();
$('volume').oninput = () => { $('volume-value').textContent = `${$('volume').value}%`; };
$('preset-select').onchange = () => { const preset = presets.find(p => p.id === $('preset-select').value); $('preset-credit').textContent = preset?.credit || ''; if (preset) renderPresetNotes(preset); };
$('setup-form').onsubmit = event => {
  event.preventDefault();
  const preset = presets.find(p => p.id === $('preset-select').value);
  if (preset.id !== studio.session.preset.id && studio.session.accepted.size) { notice('Start a new group before changing the video. Your accepted sounds are safe.'); $('setup-dialog').close(); return; }
  studio.deviceId = $('input-select').value; studio.volume = Number($('volume').value) / 100; studio.engine.setVolume(studio.volume);
  if (preset.id !== studio.session.preset.id) { cleanup(); studio.session.reset(); studio.session.preset = validatePreset(preset); loadPreset(preset); setPhase('setup'); }
  $('setup-dialog').close(); notice('Setup saved. Run Check microphone before the next group.', true);
};
$('reset-button').onclick = () => {
  // Confirmation itself never destroys a take. Pause playback while the question is open.
  if (studio.checking) { cleanup(); render(); }
  studio.resumeAfterReset = !!studio.engine.job && !studio.engine.job.recording && !studio.paused;
  if (studio.resumeAfterReset) studio.engine.pause();
  $('reset-dialog').showModal(); render();
};
$('complete-reset-button').onclick = () => $('reset-button').click();
// View navigation does not seek, play, acquire a microphone, or mutate group audio.
function setView(view) {
  studio.view = view; render(); window.scrollTo(0, 0);
  $(view === 'activity' ? 'activity-title' : 'landing-title').focus({ preventScroll: true });
}
$('enter-button').onclick = () => { if (studio.view === 'landing') setView('activity'); };
$('home-button').onclick = () => { if (!$('home-button').disabled) setView('landing'); };
function cancelReset() { $('reset-dialog').close(); render(); if (studio.resumeAfterReset) studio.engine.resume().catch(error => studio.engine.fail(error)); studio.resumeAfterReset = false; }
$('cancel-reset').onclick = cancelReset;
$('reset-dialog').addEventListener('cancel', event => { event.preventDefault(); cancelReset(); });
$('confirm-reset').onclick = () => { $('reset-dialog').close(); cleanup(); studio.session.reset(); studio.section = null; studio.selectedCue = 0; studio.mode = 'foley'; studio.originalReturn = null; studio.view = 'activity'; setPhase('setup'); notice('Fresh session. The previous group’s sounds and replay section have been cleared.', true); studio.engine.seek(0).catch(error => notice(error.message)); };
// Keep keyboard focus on real controls in either modal, including at Tab boundaries.
for (const id of ['setup-dialog', 'reset-dialog']) {
  $(id).addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    const controls = [...$(id).querySelectorAll('button, select, input, [tabindex]')].filter(el => !el.disabled && el.tabIndex >= 0 && el.getClientRects().length);
    const first = controls[0], last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });
}
document.addEventListener('visibilitychange', () => { if (document.hidden && ['acquiring', 'countdown', 'recording', 'processing'].includes(studio.phase)) { stop(); notice('Recording stopped because the app left the foreground. Retry the sound. Accepted sounds are safe.'); } else if (document.hidden && studio.engine.job && !studio.paused) studio.engine.pause(); if (document.hidden && studio.checking) { cleanup(); render(); } });
window.addEventListener('pagehide', cleanup);
window.addEventListener('beforeunload', event => { if (studio.session.accepted.size || studio.session.draft) { event.preventDefault(); event.returnValue = ''; } });
$('preset-select').replaceChildren(...presets.map(p => new Option(p.title, p.id)));
try { loadPreset(studio.session.preset); render(); if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) notice('Open Foley Studio in current desktop Chrome over HTTPS to enable microphone access.'); }
catch (error) { notice(error.message); $('primary-button').disabled = true; }
