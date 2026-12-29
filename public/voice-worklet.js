// Pass the first microphone channel to the speech processor in voice.js.
registerProcessor('zzb-tap', class extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (channel) this.port.postMessage(channel.slice());
    return true;
  }
});
