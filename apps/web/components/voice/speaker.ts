import type { EventRow, RunLike } from '../shell/lib/activity';
import { phraseFor } from './phrases';

export type Preset = 'calm' | 'energetic' | 'formal';
/** The provider seam: the browser speaks locally; a cloud provider can implement the same call (#69). */
export type Speak = (text: string, preset: Preset) => void;

const PRESETS: Record<Preset, { rate: number; pitch: number; voices: string[] }> = {
  calm: { rate: 0.95, pitch: 1, voices: ['Samantha', 'Google US English'] },
  energetic: { rate: 1.15, pitch: 1.2, voices: ['Karen', 'Google UK English Female'] },
  formal: { rate: 0.9, pitch: 0.9, voices: ['Daniel', 'Google UK English Male'] },
};
const GAP_MS = 10_000;
/** Event ids remembered so a replayed event is never spoken twice (#79). */
const SEEN = 200;

export const presetOf = (voice: unknown): Preset | null =>
  voice === 'silent' ? null : voice === 'energetic' || voice === 'formal' ? voice : 'calm';

/** Speaks with the browser's speechSynthesis, which queues utterances itself. */
export const browserSpeak: Speak = (text, preset) => {
  if (typeof window === 'undefined' || !window.speechSynthesis) return;
  const { rate, pitch, voices } = PRESETS[preset];
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.rate = rate;
  utterance.pitch = pitch;
  const system = window.speechSynthesis.getVoices();
  const voice =
    system.find((v) => voices.includes(v.name)) ?? system.find((v) => v.lang.startsWith('en'));
  if (voice) utterance.voice = voice;
  window.speechSynthesis.speak(utterance);
};

type Context = { on: boolean; runs: RunLike[]; agents: Record<string, any>[] };

/**
 * Turns events into speech: voice off and Silent agents stay quiet, an event id is spoken once, and
 * each agent speaks at most once per 10 s, except approvals, which are always spoken. Returns the text it spoke.
 */
export function createSpeaker(speak: Speak, now: () => number = Date.now) {
  const lastSpoken = new Map<string | null, number>();
  const seen = new Set<string>();
  return (event: EventRow, { on, runs, agents }: Context): string | null => {
    if (!on || seen.has(event.id)) return null;
    seen.add(event.id);
    if (seen.size > SEEN) seen.delete(seen.values().next().value!);
    const phrase = phraseFor(event, runs, agents);
    if (!phrase) return null;
    const preset = presetOf(agents.find((a) => a.id === phrase.agentId)?.voice);
    if (!preset) return null;
    const last = lastSpoken.get(phrase.agentId);
    if (!phrase.urgent && last !== undefined && now() - last < GAP_MS) return null;
    lastSpoken.set(phrase.agentId, now());
    speak(phrase.text, preset);
    return phrase.text;
  };
}
