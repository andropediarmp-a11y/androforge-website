export function createRailwaySound(context: AudioContext) {
  const duration = 2.4;
  const buffer = context.createBuffer(1, Math.round(duration * context.sampleRate), context.sampleRate);
  const samples = buffer.getChannelData(0);
  let rumble = 0;
  for (let index = 0; index < samples.length; index++) {
    const time = index / context.sampleRate;
    const noise = Math.random() * 2 - 1;
    rumble = rumble * 0.97 + noise * 0.03;
    const beat = (time + 0.03) % 0.4;
    const joint = beat < 0.11 ? beat : beat - 0.11;
    const strike = (1 - Math.exp(-joint * 480)) * Math.exp(-joint * 42) * (beat < 0.11 ? 1 : 0.62);
    const ring = Math.sin(joint * 2 * Math.PI * 340) * 0.34 + Math.sin(joint * 2 * Math.PI * 920) * 0.12;
    const edge = Math.min(1, time * 300, (duration - time) * 300);
    samples[index] = edge * (rumble * 0.75 + strike * (ring + noise * 0.33));
  }

  const wheels = context.createBufferSource();
  const volume = context.createGain();
  wheels.buffer = buffer;
  wheels.loop = true;
  volume.gain.value = 0;
  wheels.connect(volume).connect(context.destination);
  wheels.start();

  return {
    move(speed: number) {
      wheels.playbackRate.setTargetAtTime(Math.min(1.7, 0.72 + speed * 0.0013), context.currentTime, 0.12);
      volume.gain.setTargetAtTime(Math.min(0.24, 0.09 + speed * 0.0004), context.currentTime, 0.035);
    },
    quiet() {
      volume.gain.setTargetAtTime(0, context.currentTime, 0.055);
    },
  };
}
