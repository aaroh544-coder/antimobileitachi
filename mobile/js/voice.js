// Web Speech API voice input & spoken reply helpers.
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition || null;

export const voiceSupported = {
  input: Boolean(SpeechRecognition),
  output: "speechSynthesis" in window
};

export function createListener({ language = "en-IN", onStart, onResult, onInterim, onError, onEnd }) {
  if (!SpeechRecognition) return null;
  let active = null;

  return {
    start() {
      if (active) {
        try { active.stop(); } catch {}
        active = null;
      }
      const rec = new SpeechRecognition();
      rec.lang = language;
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      rec.onstart = () => onStart?.();
      rec.onresult = (event) => {
        let finalText = "";
        let interimText = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const chunk = event.results[i][0].transcript;
          if (event.results[i].isFinal) finalText += chunk;
          else interimText += chunk;
        }
        if (interimText) onInterim?.(interimText.trim());
        if (finalText) onResult?.(finalText.trim());
      };
      rec.onerror = (event) => {
        onError?.(event.error || "mic-error");
      };
      rec.onend = () => {
        active = null;
        onEnd?.();
      };
      active = rec;
      rec.start();
    },
    stop() {
      if (active) {
        try { active.stop(); } catch {}
        active = null;
      }
    },
    get listening() {
      return Boolean(active);
    }
  };
}

export function stopSpeaking() {
  if (voiceSupported.output) {
    try { window.speechSynthesis.cancel(); } catch {}
  }
}

export function speak(text, { enabled = false, language = "en-IN", onStart, onEnd } = {}) {
  if (!enabled || !voiceSupported.output || !text) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(String(text).slice(0, 600));
    utter.lang = language;
    utter.rate = 1.0;
    utter.onstart = () => onStart?.();
    utter.onend = () => onEnd?.();
    utter.onerror = () => onEnd?.();
    window.speechSynthesis.speak(utter);
  } catch {
    onEnd?.();
  }
}
