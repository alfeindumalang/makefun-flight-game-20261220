// Procedural WebAudio for Terra Glide: engine hum, wind rush and UI chimes,
// all synthesized — the game ships no audio files. The context is created
// on the first user gesture (browser autoplay rules) and M mutes it.

export function createAudio() {
  let ctx = null;
  let engineOsc = null;
  let engineGain = null;
  let windGain = null;
  let muted = false;

  function ensure() {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume();
      return true;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    const master = ctx.createGain();
    master.gain.value = 0.9;
    master.connect(ctx.destination);

    // Engine: sawtooth through a lowpass, pitch follows throttle/speed.
    engineOsc = ctx.createOscillator();
    engineOsc.type = 'sawtooth';
    engineOsc.frequency.value = 62;
    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 420;
    engineGain = ctx.createGain();
    engineGain.gain.value = 0;
    engineOsc.connect(engineFilter).connect(engineGain).connect(master);
    engineOsc.start();

    // Wind: looped filtered noise, gain follows airspeed.
    const len = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = last * 0.72 + white * 0.28;
      data[i] = last * 2.4;
    }
    const wind = ctx.createBufferSource();
    wind.buffer = buffer;
    wind.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 640;
    windFilter.Q.value = 0.55;
    windGain = ctx.createGain();
    windGain.gain.value = 0;
    wind.connect(windFilter).connect(windGain).connect(master);
    wind.start();
    ctx._master = master;
    return true;
  }

  function tone(freq, at, dur, type = 'sine', vol = 0.16) {
    if (!ctx || muted) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const t0 = ctx.currentTime + at;
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(vol, t0 + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(ctx._master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  return {
    unlock() { ensure(); },
    toggleMute() {
      muted = !muted;
      if (ctx) ctx._master.gain.value = muted ? 0 : 0.9;
      return muted;
    },
    /** Per-frame: engine + wind follow the flight state. */
    update(state) {
      if (!ctx) return;
      const flying = state.phase === 'flying';
      const p = state.plane;
      const targetEngine = flying && state.fuel > 0 ? 0.028 + p.throttle * 0.05 : 0;
      engineGain.gain.setTargetAtTime(targetEngine, ctx.currentTime, 0.12);
      engineOsc.frequency.setTargetAtTime(54 + p.throttle * 58 + p.speed * 0.22, ctx.currentTime, 0.1);
      const targetWind = flying ? Math.min(0.11, Math.max(0, (p.speed - 34)) * 0.0016) : 0;
      windGain.gain.setTargetAtTime(targetWind, ctx.currentTime, 0.18);
    },
    event(name) {
      if (!ctx || muted) return;
      if (name === 'ring') {
        tone(880, 0, 0.32, 'sine', 0.18);
        tone(1318, 0.09, 0.4, 'sine', 0.16);
        tone(1760, 0.18, 0.5, 'sine', 0.12);
      } else if (name === 'missed') {
        tone(330, 0, 0.28, 'triangle', 0.15);
        tone(262, 0.14, 0.36, 'triangle', 0.15);
      } else if (name === 'won') {
        [523, 659, 784, 1046].forEach((f, i) => tone(f, i * 0.13, 0.55, 'triangle', 0.18));
      } else if (name === 'crash' || name === 'landed-early') {
        tone(72, 0, 0.7, 'sawtooth', 0.3);
        tone(48, 0.05, 0.9, 'square', 0.2);
      } else if (name === 'fuelout') {
        tone(440, 0, 0.2, 'square', 0.1);
        tone(440, 0.28, 0.2, 'square', 0.1);
      } else if (name === 'click') {
        tone(660, 0, 0.09, 'triangle', 0.1);
      }
    },
  };
}
