// AudioWorklet: spielt die Pakete des nativen Loopback-Helfers ab.
// Hält den Puffer klein: Ist mehr Ton da als erlaubt, werden die ältesten Samples
// verworfen. So wächst die Verzögerung nicht, wenn der Host schneller liefert.

class LoopbackPlayer extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.channels = opts.channels || 2;
    // Obergrenze: ca. 60 ms Ton im Puffer
    this.maxSamples = Math.round(sampleRate * 0.06) * this.channels;
    this.blocks = [];  // Float32Array-Pakete (interleaved)
    this.pos = 0;      // Position im ersten Paket
    this.queued = 0;   // verbleibende Samples insgesamt

    this.port.onmessage = (event) => {
      const block = new Float32Array(event.data);
      this.blocks.push(block);
      this.queued += block.length;
      while (this.queued > this.maxSamples && this.blocks.length > 1) {
        const first = this.blocks.shift();
        this.queued -= first.length - this.pos;
        this.pos = 0;
      }
    };
  }

  nextSample() {
    if (this.blocks.length === 0) return 0; // nichts da: Stille
    const current = this.blocks[0];
    const sample = current[this.pos];
    this.pos += 1;
    this.queued -= 1;
    if (this.pos >= current.length) {
      this.blocks.shift();
      this.pos = 0;
    }
    return sample;
  }

  process(_inputs, outputs) {
    const output = outputs[0];
    const frames = output[0].length;
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < output.length; c++) {
        output[c][i] = c < this.channels ? this.nextSample() : 0;
      }
    }
    return true;
  }
}

registerProcessor('loopback-player', LoopbackPlayer);
