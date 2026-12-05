export class MicrophoneCapture {
  constructor(context, onMeter, onFailure) { this.context = context; this.onMeter = onMeter; this.onFailure = onFailure; this.closed = false; }
  async open(deviceId) {
    if (!navigator.mediaDevices?.getUserMedia || !this.context.audioWorklet) throw new Error('Open Foley Studio in current desktop Chrome over HTTPS to use your microphone.');
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: deviceId ? { exact: deviceId } : undefined, channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false });
    if (this.closed) { stream.getTracks().forEach(track => track.stop()); return; }
    this.stream = stream;
    const track = stream.getAudioTracks()[0];
    if (!track || track.readyState !== 'live') throw new Error('The microphone disconnected. Reconnect it and run Check microphone.');
    track.onended = () => { if (!this.closed) this.onFailure(new Error('The microphone disconnected. Reconnect it, then try Check microphone. Accepted sounds are safe.')); };
    track.onmute = () => { this.muteTimer = setTimeout(() => { if (!this.closed && track.muted) this.onFailure(new Error('The microphone stopped sending audio. Reconnect it and check the input before retrying.')); }, 1200); };
    await this.context.audioWorklet.addModule(new URL('./capture-worklet.js', import.meta.url));
    if (this.closed) return;
    this.node = new AudioWorkletNode(this.context, 'foley-capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    this.source = this.context.createMediaStreamSource(stream);
    this.node.port.onmessage = ({ data }) => {
      if (this.closed) return;
      if (data.type === 'meter') this.onMeter(data);
      if (data.type === 'take' && this.pending?.token === data.token) { clearTimeout(this.pending.timer); this.pending.resolve(data); this.pending = null; }
    };
    this.node.onprocessorerror = () => this.onFailure(new Error('Audio capture failed. Stop this take and try Check microphone again.'));
    this.source.connect(this.node); this.node.connect(this.context.destination);
  }
  record(token, startTime, duration) {
    if (!this.node || this.closed) throw new Error('The microphone is not ready. Run Check microphone and retry.');
    this.node.port.postMessage({ type: 'record', token, startFrame: Math.round(startTime * this.context.sampleRate), length: Math.round(duration * this.context.sampleRate) });
  }
  finish(token) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending = null; reject(new Error('The recording did not finish. Retry this sound. Accepted sounds are safe.')); }, 2500);
      this.pending = { token, resolve, reject, timer }; this.node.port.postMessage({ type: 'finish' });
    });
  }
  close() {
    this.closed = true; clearTimeout(this.muteTimer);
    if (this.pending) { clearTimeout(this.pending.timer); this.pending.reject(new Error('Capture canceled')); this.pending = null; }
    this.stream?.getTracks().forEach(track => { track.onended = null; track.onmute = null; track.stop(); });
    this.source?.disconnect(); this.node?.disconnect();
    if (this.node) { this.node.port.onmessage = null; this.node.port.close(); }
    this.source = null; this.node = null; this.stream = null;
  }
}

// The movie has ONE output: media element -> automatic gate -> user gain.
// Student PCM has its own gain. Cue edges are scheduled on the audio clock;
// video frames and a short watchdog keep that schedule anchored to the picture.
export class VideoEngine {
  constructor(video, onTime, onPauseState) {
    this.video = video; this.onTime = onTime; this.onPauseState = onPauseState; this.generation = 0; this.paused = false;
    this.sources = new Set(); this.seekOperation = 0; this.movieVolume = .8; this.movieMuted = false; this.effectsMuted = false;
    video.muted = true; video.defaultMuted = true;
    video.addEventListener('playing', () => this.playing());
    video.addEventListener('waiting', () => { this.silence(); if (this.job?.recording && this.job.started) this.fail(new Error('Video playback stalled during recording. This take was discarded; retry the sound.')); });
    video.addEventListener('seeking', () => this.silence());
    video.addEventListener('seeked', () => { if (this.job && !this.paused && !video.paused && !this.seeking) this.schedule(); });
    video.addEventListener('ratechange', () => { if (this.job && !video.paused) this.schedule(); });
    video.addEventListener('ended', () => this.end());
    video.addEventListener('error', () => { if (this.job) this.fail(new Error('The local video could not play. Check the preset file and reload the app.')); });
    video.addEventListener('pause', () => { this.silence(); if (this.job?.recording && !this.finishing) this.fail(new Error('Recording was interrupted. Retry the sound from the beginning.')); });
  }
  async unlock() {
    if (!this.context) {
      this.context = new AudioContext({ latencyHint: 'interactive' });
      this.gain = this.context.createGain(); this.gain.connect(this.context.destination);
      this.originalGate = this.context.createGain(); this.originalGate.gain.value = 0;
      this.originalGain = this.context.createGain(); this.originalGain.connect(this.context.destination);
      this.originalSource = this.context.createMediaElementSource(this.video);
      this.originalSource.connect(this.originalGate); this.originalGate.connect(this.originalGain);
      // Creating the source reroutes native output; unmuting cannot duplicate it.
      this.video.defaultMuted = false; this.video.muted = false; this.video.volume = 1;
      this.setVolume(this.volume ?? .8); this.setMovieVolume(this.movieVolume);
    }
    await this.context.resume();
    if (this.context.state !== 'running') throw new Error('Audio is paused by the browser. Click the activity button again to enable sound.');
    return this.context;
  }
  setVolume(value) { this.volume = value; if (this.gain) this.gain.gain.value = this.effectsMuted ? 0 : value; }
  setMovieVolume(value) { this.movieVolume = value; if (this.originalGain) this.originalGain.gain.value = this.movieMuted ? 0 : value; }
  setMovieMuted(value) { this.movieMuted = value; this.setMovieVolume(this.movieVolume); }
  setEffectsMuted(value) { this.effectsMuted = value; this.setVolume(this.volume ?? .8); }
  movieAllowed(time, job = this.job) {
    return !!job && (job.mode === 'original' || (job.mode === 'student' && !job.cues.some(c => time >= c.start && time < c.end)));
  }
  async seek(time, generation = this.generation) {
    const v = this.video;
    if (v.readyState < 1) await new Promise((resolve, reject) => {
      const cleanup = () => { clearTimeout(timer); v.removeEventListener('loadedmetadata', ready); v.removeEventListener('error', failed); };
      const ready = () => { cleanup(); resolve(); }; const failed = () => { cleanup(); reject(new Error('Could not load the bundled video. Check the local video file.')); };
      const timer = setTimeout(failed, 5000); v.addEventListener('loadedmetadata', ready); v.addEventListener('error', failed);
    });
    if (generation !== this.generation) return false;
    if (Math.abs(v.currentTime - time) > .005) await new Promise((resolve, reject) => {
      const cleanup = () => { clearTimeout(timer); v.removeEventListener('seeked', ready); };
      const ready = () => { cleanup(); resolve(); }; const timer = setTimeout(() => { cleanup(); reject(new Error('Video seeking failed. Stop and retry this cue.')); }, 4000);
      v.addEventListener('seeked', ready); v.currentTime = time;
    });
    if (generation !== this.generation) return false;
    this.onTime(v.currentTime); return true;
  }
  async start(job) {
    this.stop(); const generation = this.generation;
    this.job = job; this.paused = false;
    if (!await this.seek(job.start, generation) || generation !== this.generation) return;
    job.buffers = (job.takes || (job.samples ? [{ start: job.audioStart, end: job.end, take: { samples: job.samples, sampleRate: job.sampleRate } }] : [])).map(({ start, end, take }) => {
      const buffer = this.context.createBuffer(1, take.samples.length, take.sampleRate); buffer.copyToChannel(take.samples, 0);
      return { start, end, buffer };
    });
    job.lastTime = this.video.currentTime; job.lastAdvance = performance.now();
    this.timer = setInterval(() => this.tick(), 12);
    this.frames(generation);
    await this.video.play();
    // A canceled play promise must never restart an old activity.
    if (generation !== this.generation) return;
    if (!job.started) this.playing();
  }
  playing() {
    const job = this.job; if (!job || this.paused) return;
    if (!job.started) { job.started = true; job.onStart?.(this.context?.currentTime, this.video.currentTime); }
    this.schedule();
  }
  frames(generation) {
    if (!this.video.requestVideoFrameCallback) return;
    this.frame = this.video.requestVideoFrameCallback(() => { if (generation !== this.generation) return; this.tick(); this.frames(generation); });
  }
  schedule() {
    this.silence(); const job = this.job, v = this.video, ctx = this.context;
    if (!job || !ctx || this.paused || v.paused || v.seeking || this.seeking) return;
    const time = v.currentTime, now = ctx.currentTime, rate = v.playbackRate;
    // Use the first audio frame at/after each edge. The epsilon only removes
    // floating-point noise at integer frame boundaries (e.g. 4800.000000001).
    const frame = Math.round(now * ctx.sampleRate);
    const at = position => (frame + Math.ceil((position - time) / rate * ctx.sampleRate - 1e-7)) / ctx.sampleRate;
    // A step is sampled at audio-frame boundaries. Put it between the previous
    // frame and the first affected frame, avoiding a platform's late rounding
    // of exact times such as 4.4 seconds. No preceding sample is changed.
    const gateAt = position => Math.max(now, at(position) - .5 / ctx.sampleRate);
    const gate = this.originalGate.gain;
    gate.setValueAtTime(this.movieAllowed(time) ? 1 : 0, now);
    if (job.mode === 'student') for (const cue of job.cues) {
      if (cue.start > time && cue.start < job.end) gate.setValueAtTime(0, gateAt(cue.start));
      if (cue.end > time && cue.end < job.end) gate.setValueAtTime(1, gateAt(cue.end));
    }
    gate.setValueAtTime(0, gateAt(Math.max(time, job.end)));
    // The capture worklet already aligns sample zero to the cue start, including
    // startup delay. Offsetting here must not apply that compensation twice.
    if (job.mode !== 'original') for (const item of job.buffers || []) {
      const start = Math.max(time, item.start), end = Math.min(job.end, item.end, item.start + item.buffer.duration);
      if (end <= start) continue;
      const source = ctx.createBufferSource(); source.buffer = item.buffer; source.playbackRate.value = rate; source.connect(this.gain);
      const when = at(start), offset = start - item.start;
      source.start(when, offset, end - start); source.stop(at(end));
      this.sources.add(source); source.onended = () => { this.sources.delete(source); source.disconnect(); };
    }
    this.sound = this.sources.values().next().value || null;
    this.audioAnchor = { video: time, audio: now, rate };
  }
  stopSound() { for (const source of this.sources) { source.onended = null; try { source.stop(); } catch {} source.disconnect(); } this.sources.clear(); this.sound = null; }
  silence() { if (this.originalGate) { const gain = this.originalGate.gain; gain.cancelScheduledValues(0); gain.setValueAtTime(0, this.context.currentTime); } this.stopSound(); this.audioAnchor = null; }
  tick() {
    const job = this.job; if (!job || this.paused) return;
    if (this.seeking || this.video.seeking) return;
    const time = this.video.currentTime; this.onTime(time);
    if (time >= job.end) { this.end(); return; }
    if (time !== job.lastTime) { job.lastAdvance = performance.now(); job.lastTime = time; }
    if (job.started && performance.now() - job.lastAdvance > 2500) { this.fail(new Error('Video playback stopped advancing. Stop and retry the current cue.')); return; }
    if (this.audioAnchor && Math.abs(this.audioAnchor.video + (this.context.currentTime - this.audioAnchor.audio) * this.audioAnchor.rate - time) > .025) this.schedule();
  }
  end() { if (!this.job) return; const job = this.job; this.finishing = true; this.stop(); this.finishing = false; this.video.currentTime = Math.min(job.end, this.video.duration); this.onTime(this.video.currentTime); job.onEnd?.(); }
  fail(error) { const callback = this.job?.onError; this.stop(); callback?.(error); }
  pause() { if (!this.job || this.job.recording) return; this.paused = true; this.video.pause(); this.silence(); this.onPauseState(true); }
  async resume() { const job = this.job, generation = this.generation; if (!job || !this.paused) return; await this.unlock(); if (this.job !== job || generation !== this.generation) return; this.paused = false; job.lastAdvance = performance.now(); this.onPauseState(false); await this.video.play(); if (generation === this.generation && !this.paused) this.schedule(); }
  async seekPlayback(time, resume = false) {
    const job = this.job; if (job?.recording) return false;
    this.pause(); this.silence(); const operation = ++this.seekOperation;
    this.seeking = true;
    const valid = await this.seek(time);
    if (!valid || operation !== this.seekOperation) return false;
    this.seeking = false;
    if (job) { job.lastTime = this.video.currentTime; job.lastAdvance = performance.now(); }
    if (resume && job === this.job) await this.resume();
    return true;
  }
  stop() { this.generation++; this.seekOperation = (this.seekOperation || 0) + 1; this.seeking = false; this.job = null; clearInterval(this.timer); if (this.frame) this.video.cancelVideoFrameCallback(this.frame); this.video.pause(); this.silence(); this.paused = false; }
}
