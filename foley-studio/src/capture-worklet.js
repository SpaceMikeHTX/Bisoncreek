class FoleyCapture extends AudioWorkletProcessor {
  constructor() {
    super(); this.active = null; this.meterFrames = 0; this.energy = 0; this.peak = 0;
    this.port.onmessage = ({ data }) => {
      if (data.type === 'record') this.active = { start: data.startFrame, length: data.length, samples: new Float32Array(data.length), captured: 0, token: data.token };
      if (data.type === 'finish' && this.active) {
        const take = this.active; this.active = null;
        this.port.postMessage({ type: 'take', samples: take.samples, captured: take.captured, token: take.token }, [take.samples.buffer]);
      }
    };
  }
  process(inputs) {
    const input = inputs[0]?.[0];
    if (input) {
      for (const sample of input) { this.energy += sample * sample; this.peak = Math.max(this.peak, Math.abs(sample)); }
      this.meterFrames += input.length;
      if (this.meterFrames >= sampleRate / 15) {
        this.port.postMessage({ type: 'meter', rms: Math.sqrt(this.energy / this.meterFrames), peak: this.peak });
        this.meterFrames = 0; this.energy = 0; this.peak = 0;
      }
      const take = this.active;
      if (take) {
        const from = Math.max(0, take.start - currentFrame);
        const to = Math.min(input.length, take.start + take.length - currentFrame);
        if (to > from) { take.samples.set(input.subarray(from, to), currentFrame + from - take.start); take.captured += to - from; }
      }
    }
    // Never monitor microphone audio through the speakers.
    return true;
  }
}
registerProcessor('foley-capture', FoleyCapture);
