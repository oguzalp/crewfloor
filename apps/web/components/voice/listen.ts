// The DOM lib has no Web Speech recognition types, so only the parts used here are typed.
type Recognition = {
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
};
type RecognitionClass = new () => Recognition;
type Handlers = {
  onText: (text: string) => void;
  onError: (code: string) => void;
  onEnd: () => void;
};
/** The provider seam, like Speak: the browser transcribes locally; a cloud provider could do the same. */
export type Listen = (handlers: Handlers) => { stop: () => void } | null;

function recognitionClass(): RecognitionClass | undefined {
  if (typeof window === 'undefined') return undefined;
  const speech = window as unknown as Record<string, RecognitionClass | undefined>;
  return speech.SpeechRecognition ?? speech.webkitSpeechRecognition;
}

/** Firefox has no speech recognition. */
export const canListen = () => Boolean(recognitionClass());

/**
 * Starts the browser's speech recognition. The browser asks for the microphone on the first start.
 * onText gets the whole transcript so far each time it changes; onEnd runs once it has stopped.
 */
export const browserListen: Listen = ({ onText, onError, onEnd }) => {
  const Recognition = recognitionClass();
  if (!Recognition) return null;
  const recognition = new Recognition();
  // Keeps listening through pauses while the key or button is held.
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.onresult = (event) =>
    onText(
      Array.from(event.results, (result) => result[0]?.transcript ?? '')
        .join('')
        .trim(),
    );
  recognition.onerror = (event) => onError(event.error);
  recognition.onend = onEnd;
  try {
    recognition.start();
  } catch {
    onError('start-failed');
    return null;
  }
  return { stop: () => recognition.stop() };
};

const MESSAGES: Record<string, string> = {
  'not-allowed': 'Microphone blocked. Allow it in your browser’s site settings.',
  'service-not-allowed': 'Microphone blocked. Allow it in your browser’s site settings.',
  'audio-capture': 'No microphone found.',
  'no-speech': 'No speech heard. Hold and speak again.',
};

/** User-facing text for a recognition error code; '' when there is nothing to say. */
export const dictationError = (code: string) =>
  code === 'aborted' ? '' : (MESSAGES[code] ?? `Voice input failed (${code}).`);
