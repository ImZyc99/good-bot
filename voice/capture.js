// Downsample the AudioContext's hardware rate to mono, signed 16-bit PCM.
// Carry fractional source samples across render quanta and 20 ms packets.
class MomoRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.remaining = this.ratio;
    this.total = 0;
    this.offset = 0;
    this.packet = new DataView(new ArrayBuffer(640));
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    for (const sample of channel) {
      let weight = 1;
      while (weight > 0.000001) {
        const part = Math.min(this.remaining, weight);
        this.total += sample * part;
        this.remaining -= part;
        weight -= part;
        if (this.remaining < 0.000001) {
          const value = Math.max(-1, Math.min(1, this.total / this.ratio));
          this.packet.setInt16(this.offset, Math.round(value * (value < 0 ? 32768 : 32767)), true);
          this.offset += 2;
          if (this.offset === 640) {
            const bytes = this.packet.buffer;
            this.port.postMessage(bytes, [bytes]);
            this.packet = new DataView(new ArrayBuffer(640));
            this.offset = 0;
          }
          this.remaining = this.ratio;
          this.total = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('momo-recorder', MomoRecorder);
