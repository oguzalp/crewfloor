import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';
import { browserListen, canListen, dictationError } from './listen';

type KeyLike = { type: string; key: string; code: string; altKey: boolean; repeat: boolean };
export type KeyAction = 'start' | 'stop' | 'swallow' | null;

/**
 * Hold-to-talk keys: hold Space in the empty, focused command bar, or hold Alt+V anywhere.
 * While listening, Space and V are swallowed so held keys type nothing. `code` is used for V
 * because Alt+V types a symbol on a Mac.
 */
export function dictationKey(
  e: KeyLike,
  state: { listening: boolean; inputFocusedEmpty: boolean },
): KeyAction {
  const space = e.key === ' ';
  const altV = e.altKey && e.code === 'KeyV';
  if (e.type === 'keydown') {
    if (state.listening) return space || altV ? 'swallow' : null;
    if (e.repeat) return null;
    return altV || (space && state.inputFocusedEmpty) ? 'start' : null;
  }
  if (e.type !== 'keyup' || !state.listening) return null;
  return space || e.code === 'KeyV' || e.key === 'Alt' ? 'stop' : null;
}

const noSubscribe = () => () => {};
type Session = RefObject<{ stop: () => void } | null>;

/** Listens on the whole window, so Alt+V works anywhere on the page. */
function useHoldToTalkKeys(
  enabled: boolean,
  input: RefObject<HTMLTextAreaElement | null>,
  session: Session,
  start: () => void,
  stop: () => void,
) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const field = input.current;
      const action = dictationKey(e, {
        listening: session.current !== null,
        inputFocusedEmpty: !!field && document.activeElement === field && field.value === '',
      });
      if (!action) return;
      e.preventDefault();
      if (action === 'start') start();
      if (action === 'stop') stop();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
    };
  }, [enabled, input, session, start, stop]);
}

/** Dictation into a text field: the transcript is added after the field's text, never sent. */
export function useDictation(
  input: RefObject<HTMLTextAreaElement | null>,
  onText: (text: string) => void,
) {
  // The server cannot know the browser, so it renders the button as supported.
  const supported = useSyncExternalStore(noSubscribe, canListen, () => true);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState('');
  const session = useRef<{ stop: () => void } | null>(null);
  const latestOnText = useRef(onText);
  useEffect(() => {
    latestOnText.current = onText;
  });

  const start = useCallback(() => {
    if (session.current) return;
    setError('');
    const before = input.current?.value.trim() ?? '';
    input.current?.focus();
    session.current = browserListen({
      onText: (text) => latestOnText.current(before && text ? `${before} ${text}` : before || text),
      onError: (code) => setError(dictationError(code)),
      onEnd: () => {
        session.current = null;
        setListening(false);
      },
    });
    setListening(session.current !== null);
  }, [input]);
  const stop = useCallback(() => session.current?.stop(), []);

  useHoldToTalkKeys(supported, input, session, start, stop);
  useEffect(() => () => session.current?.stop(), []);

  return { supported, listening, error, start, stop };
}
