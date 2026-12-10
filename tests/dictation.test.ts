import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserListen, canListen, dictationError } from '../apps/web/components/voice/listen';
import { dictationKey } from '../apps/web/components/voice/use-dictation';

const key = (type: string, k: string, extra: Partial<KeyboardEvent> = {}) => ({
  type,
  key: k,
  code: k === ' ' ? 'Space' : `Key${k.toUpperCase()}`,
  altKey: false,
  repeat: false,
  ...extra,
});
const idle = { listening: false, inputFocusedEmpty: true };
const listening = { listening: true, inputFocusedEmpty: false };

describe('dictationKey', () => {
  it('starts on Space only in the empty, focused command bar', () => {
    expect(dictationKey(key('keydown', ' '), idle)).toBe('start');
    expect(dictationKey(key('keydown', ' '), { ...idle, inputFocusedEmpty: false })).toBeNull();
    expect(dictationKey(key('keydown', ' ', { repeat: true }), idle)).toBeNull();
  });

  it('starts on Alt+V anywhere, by key position (a Mac types √)', () => {
    const altV = key('keydown', '√', { code: 'KeyV', altKey: true });
    expect(dictationKey(altV, { ...idle, inputFocusedEmpty: false })).toBe('start');
    expect(dictationKey(key('keydown', 'v'), { ...idle, inputFocusedEmpty: false })).toBeNull();
  });

  it('swallows held keys while listening and stops on release', () => {
    expect(dictationKey(key('keydown', ' ', { repeat: true }), listening)).toBe('swallow');
    expect(dictationKey(key('keydown', 'a'), listening)).toBeNull();
    expect(dictationKey(key('keyup', ' '), listening)).toBe('stop');
    expect(dictationKey(key('keyup', 'v'), listening)).toBe('stop');
    expect(dictationKey(key('keyup', 'Alt', { code: 'AltLeft' }), listening)).toBe('stop');
    expect(dictationKey(key('keyup', ' '), idle)).toBeNull();
  });
});

class FakeRecognition {
  static last: FakeRecognition;
  static failStart = false;
  continuous = false;
  interimResults = false;
  onresult: ((e: { results: { transcript: string }[][] }) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  started = false;
  constructor() {
    FakeRecognition.last = this;
  }
  start() {
    if (FakeRecognition.failStart) throw new Error('InvalidStateError');
    this.started = true;
  }
  stop() {
    this.onend?.();
  }
}

const handlers = () => ({ onText: vi.fn(), onError: vi.fn(), onEnd: vi.fn() });

describe('browserListen', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    FakeRecognition.failStart = false;
  });

  it('is unsupported without SpeechRecognition (Firefox)', () => {
    vi.stubGlobal('window', {});
    expect(canListen()).toBe(false);
    expect(browserListen(handlers())).toBeNull();
  });

  it('joins results into one transcript and ends on stop', () => {
    vi.stubGlobal('window', { webkitSpeechRecognition: FakeRecognition });
    const h = handlers();
    const session = browserListen(h);
    const r = FakeRecognition.last;
    expect(canListen()).toBe(true);
    expect([r.started, r.continuous, r.interimResults]).toEqual([true, true, true]);
    r.onresult?.({ results: [[{ transcript: 'fix the' }], [{ transcript: ' login form ' }]] });
    expect(h.onText).toHaveBeenLastCalledWith('fix the login form');
    session?.stop();
    expect(h.onEnd).toHaveBeenCalledOnce();
  });

  it('reports a blocked microphone and a failed start', () => {
    vi.stubGlobal('window', { SpeechRecognition: FakeRecognition });
    const h = handlers();
    browserListen(h);
    FakeRecognition.last.onerror?.({ error: 'not-allowed' });
    expect(h.onError).toHaveBeenCalledWith('not-allowed');
    FakeRecognition.failStart = true;
    expect(browserListen(h)).toBeNull();
    expect(h.onError).toHaveBeenLastCalledWith('start-failed');
  });
});

describe('dictationError', () => {
  it('explains known errors and stays quiet when aborted', () => {
    expect(dictationError('not-allowed')).toMatch(/Microphone blocked/);
    expect(dictationError('aborted')).toBe('');
    expect(dictationError('network')).toBe('Voice input failed (network).');
  });
});
