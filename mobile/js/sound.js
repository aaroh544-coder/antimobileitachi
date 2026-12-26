// Quiet synthesized UI cues inspired by src/Itachi.Core/Sound/Synth.cs.
// Uses Web Audio oscillators only — no audio files or samples required.
let ctx = null;

function ensureContext() {
  if (!ctx && (window.AudioContext || window.webkitAudioContext)) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    ctx = new AudioCtx();
  }
  if (ctx && ctx.state === "suspended") {
    ctx.resume().catch(() => {});
  }
  return ctx;
}

function tone(freq, duration, { type = "sine", gain = 0.045, delay = 0, slideTo = null } = {}) {
  const c = ensureContext();
  if (!c) return;
  const now = c.currentTime + delay;
  const osc = c.createOscillator();
  const amp = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  if (slideTo !== null) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, slideTo), now + duration);
  }
  amp.gain.setValueAtTime(0.0001, now);
  amp.gain.exponentialRampToValueAtTime(gain, now + 0.012);
  amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(amp).connect(c.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

export function playCue(name, enabled = true) {
  if (!enabled) return;
  try {
    switch (name) {
      case "wake":
        tone(280, 0.14, { slideTo: 520, gain: 0.04 });
        tone(660, 0.18, { delay: 0.06, gain: 0.03 });
        break;
      case "heard":
        tone(520, 0.08, { gain: 0.032 });
        break;
      case "tick":
        tone(880, 0.035, { type: "triangle", gain: 0.02 });
        break;
      case "done":
        // Played only when an action actually succeeded and was verified
        tone(523.25, 0.12, { gain: 0.035 });
        tone(783.99, 0.22, { delay: 0.075, gain: 0.04 });
        break;
      case "warn":
        tone(340, 0.13, { type: "triangle", gain: 0.045 });
        tone(260, 0.18, { type: "triangle", delay: 0.11, gain: 0.04 });
        break;
      case "dismiss":
        tone(420, 0.12, { slideTo: 180, gain: 0.03 });
        break;
      default:
        break;
    }
  } catch {
    // Audio may be blocked until first user gesture
  }
}
