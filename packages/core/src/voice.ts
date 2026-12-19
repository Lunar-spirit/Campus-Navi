// voice.ts — what voice guidance says for each step, in English or the campus's local language, and
// which of the phone's voices to use. Pure: the viewer only hands the sentence to speechSynthesis.
//
// English reads the on-screen sentence with units spelled out. Other languages are built from the
// step's pieces (StepParts / FloorChange), so turns and distances are said properly; room and landmark
// names stay as the map spells them. Languages without phrases here fall back to English.

import type { FloorChange, Step, StepParts, Turn } from './steps';

/** Languages with their own phrases (besides English). Have a native speaker check them before use. */
export const VOICE_LANGUAGES: Record<string, string> = { en: 'English', hi: 'हिन्दी (Hindi)', kn: 'ಕನ್ನಡ (Kannada)' };

/** "kn-IN" → "kn". */
export const baseLanguage = (lang: string): string => lang.toLowerCase().split('-')[0];

/** True when there are phrases for this language. */
export const hasPhrases = (lang: string): boolean => baseLanguage(lang) in VOICE_LANGUAGES;

interface Phrases {
  meters: (m: number) => string;
  walk: (m: string) => string; // "walk straight 12 metres"
  walkTo: (m: string, to: string) => string; // "walk straight 12 metres to the water cooler"
  leave: (room: string) => string;
  turn: Record<Turn, string>; // the action at the end of a step
  turnAfter: (turn: Turn, landmark: string) => string;
  then: (a: string, b: string) => string;
  firstTurn: Record<Turn, string>;
  arrive: (place: string | undefined, side: Turn, after?: string) => string;
  towards: (m: string, what: string) => string;
  connector: Record<FloorChange['kind'], string>;
  change: (c: FloorChange, what: string) => string;
  arrived: string;
}

const en: Phrases = {
  meters: (m) => (m === 1 ? '1 metre' : `${m} metres`),
  walk: (m) => `Walk straight ${m}`,
  walkTo: (m, to) => `Walk straight ${m} to the ${to}`,
  leave: (room) => `Leave ${room}`,
  turn: { left: 'turn left', right: 'turn right', uturn: 'turn around', straight: 'keep going straight' },
  turnAfter: (t, l) => (t === 'straight' ? `keep going straight past the ${l}` : `${en.turn[t]} after the ${l}`),
  then: (a, b) => `${a}, then ${b}`,
  firstTurn: { left: 'Turn left', right: 'Turn right', uturn: 'Turn around', straight: 'Go straight ahead' },
  arrive: (place, side, after) => (place ? `${place} is ${{ left: 'on your left', right: 'on your right', uturn: 'behind you', straight: 'straight ahead' }[side]}${after ? `, just after the ${after}` : ''}.` : 'You have arrived.'),
  towards: (m, what) => `Walk straight ${m} to ${what}.`,
  connector: { stairs: 'the stairs', elevator: 'the lift', entrance: 'the entrance' },
  change: () => '', // English uses the on-screen sentence
  arrived: 'You have arrived.',
};

const hi: Phrases = {
  meters: (m) => `${m} मीटर`,
  walk: (m) => `सीधे ${m} चलें`,
  walkTo: (m, to) => `${to} तक सीधे ${m} चलें`,
  leave: (room) => `${room} से बाहर निकलें`,
  turn: { left: 'बाएँ मुड़ें', right: 'दाएँ मुड़ें', uturn: 'पीछे मुड़ें', straight: 'सीधे चलते रहें' },
  turnAfter: (t, l) => (t === 'straight' ? `${l} के आगे सीधे चलते रहें` : `${l} के बाद ${hi.turn[t]}`),
  then: (a, b) => `${a}, फिर ${b}`,
  firstTurn: { left: 'बाएँ मुड़ें', right: 'दाएँ मुड़ें', uturn: 'पीछे मुड़ें', straight: 'सीधे आगे चलें' },
  arrive: (place, side, after) =>
    place
      ? `${after ? `${after} के ठीक बाद, ` : ''}${place} ${{ left: 'आपके बाईं ओर', right: 'आपके दाईं ओर', uturn: 'आपके पीछे', straight: 'आपके सामने' }[side]} है।`
      : 'आप पहुँच गए हैं।',
  towards: (m, what) => `${what} तक सीधे ${m} चलें।`,
  connector: { stairs: 'सीढ़ियों', elevator: 'लिफ़्ट', entrance: 'प्रवेश द्वार' },
  change: (c, what) =>
    c.kind === 'entrance'
      ? c.toName === 'Outside'
        ? 'प्रवेश द्वार से बाहर जाएँ।'
        : `प्रवेश द्वार से ${c.toName} के अंदर जाएँ।`
      : `${what} से ${c.up ? 'ऊपर' : 'नीचे'} ${c.toName} पर जाएँ।`,
  arrived: 'आप पहुँच गए हैं।',
};

const kn: Phrases = {
  meters: (m) => `${m} ಮೀಟರ್`,
  walk: (m) => `ನೇರವಾಗಿ ${m} ನಡೆಯಿರಿ`,
  walkTo: (m, to) => `${to} ವರೆಗೆ ನೇರವಾಗಿ ${m} ನಡೆಯಿರಿ`,
  leave: (room) => `${room} ಇಂದ ಹೊರಗೆ ಬನ್ನಿ`,
  turn: { left: 'ಎಡಕ್ಕೆ ತಿರುಗಿ', right: 'ಬಲಕ್ಕೆ ತಿರುಗಿ', uturn: 'ಹಿಂದಕ್ಕೆ ತಿರುಗಿ', straight: 'ನೇರವಾಗಿ ಮುಂದುವರಿಯಿರಿ' },
  turnAfter: (t, l) => (t === 'straight' ? `${l} ದಾಟಿ ನೇರವಾಗಿ ಮುಂದುವರಿಯಿರಿ` : `${l} ನಂತರ ${kn.turn[t]}`),
  then: (a, b) => `${a}, ನಂತರ ${b}`,
  firstTurn: { left: 'ಎಡಕ್ಕೆ ತಿರುಗಿ', right: 'ಬಲಕ್ಕೆ ತಿರುಗಿ', uturn: 'ಹಿಂದಕ್ಕೆ ತಿರುಗಿ', straight: 'ನೇರವಾಗಿ ಮುಂದೆ ಹೋಗಿ' },
  arrive: (place, side, after) =>
    place
      ? `${after ? `${after} ನಂತರ, ` : ''}${place} ${{ left: 'ನಿಮ್ಮ ಎಡಭಾಗದಲ್ಲಿದೆ', right: 'ನಿಮ್ಮ ಬಲಭಾಗದಲ್ಲಿದೆ', uturn: 'ನಿಮ್ಮ ಹಿಂದೆ ಇದೆ', straight: 'ನಿಮ್ಮ ಮುಂದೆ ಇದೆ' }[side]}.`
      : 'ನೀವು ತಲುಪಿದ್ದೀರಿ.',
  towards: (m, what) => `${what} ವರೆಗೆ ನೇರವಾಗಿ ${m} ನಡೆಯಿರಿ.`,
  connector: { stairs: 'ಮೆಟ್ಟಿಲುಗಳ', elevator: 'ಲಿಫ್ಟ್', entrance: 'ಪ್ರವೇಶದ್ವಾರದ' },
  change: (c, what) =>
    c.kind === 'entrance'
      ? c.toName === 'Outside'
        ? 'ಪ್ರವೇಶದ್ವಾರದ ಮೂಲಕ ಹೊರಗೆ ಹೋಗಿ.'
        : `ಪ್ರವೇಶದ್ವಾರದ ಮೂಲಕ ${c.toName} ಒಳಗೆ ಹೋಗಿ.`
      : `${what} ಮೂಲಕ ${c.up ? 'ಮೇಲೆ' : 'ಕೆಳಗೆ'} ${c.toName} ಗೆ ಹೋಗಿ.`,
  arrived: 'ನೀವು ತಲುಪಿದ್ದೀರಿ.',
};

const PHRASES: Record<string, Phrases> = { en, hi, kn };

/** English on screen → English for the ear: "24 m" becomes "24 metres", "U-turn" stays readable. */
export function speakableEnglish(text: string): string {
  return text.replace(/\b(\d+) m\b/g, (_, n: string) => en.meters(Number(n))).replace(/\s+/g, ' ').trim();
}

/** The sentence voice guidance says for a step, in `lang` (BCP-47, e.g. "kn-IN"); English when there are no phrases. */
export function voiceText(step: Step, lang = 'en'): string {
  const ph = PHRASES[baseLanguage(lang)];
  if (!ph || ph === en) return speakableEnglish(step.text);
  if (step.change) {
    // A named staircase keeps its name ("Stairs A"); a plain one is said in the language.
    const own = step.change.name?.trim();
    const what = own && step.change.kind !== 'entrance' && !/^(stairs?|staircase|lifts?|elevators?)$/i.test(own) ? own : ph.connector[step.change.kind];
    return ph.change(step.change, what);
  }
  const p = step.parts;
  if (!p) return speakableEnglish(step.text); // "You are already at …"
  return partsSentence(ph, p);
}

function partsSentence(ph: Phrases, p: StepParts): string {
  const m = ph.meters(p.walkM);
  let walk = p.to && !p.towards && !p.arrive ? ph.walkTo(m, p.to) : ph.walk(m);
  if (p.leave) walk = p.walkM === 0 ? ph.leave(p.leave) : ph.then(ph.leave(p.leave), walk);
  let text: string;
  if (p.towards) text = ph.towards(m, p.towards.startsWith('the ') ? translateConnector(ph, p.towards) : p.towards);
  else if (p.arrive) text = p.arrive.place ? `${walk}. ${ph.arrive(p.arrive.place, p.arrive.side, p.after)}` : `${walk}. ${ph.arrived}`;
  else {
    const turn = p.then ?? 'straight';
    text = ph.then(walk, p.after ? ph.turnAfter(turn, p.after) : ph.turn[turn]);
  }
  if (p.leave && p.walkM > 0 && p.towards) text = `${ph.leave(p.leave)}. ${text}`;
  return p.firstTurn === undefined ? text : ph.then(ph.firstTurn[p.firstTurn], text);
}

/** "the stairs" / "the elevator" / "the entrance" → the language's own word. */
function translateConnector(ph: Phrases, towards: string): string {
  const kind = towards.slice(4) as FloorChange['kind'];
  return ph.connector[kind] ?? towards;
}

/** A phone voice, as speechSynthesis.getVoices() lists them. */
export interface VoiceInfo {
  lang: string; // "en-IN", "kn_IN" on some Androids
  name: string;
  localService?: boolean;
  default?: boolean;
}

/**
 * The best voice for a language: same language and region (en-IN for an Indian campus) first, then the
 * same language anywhere; voices on the phone (work offline) before network ones. Null when the phone has none.
 */
export function pickVoice<V extends VoiceInfo>(voices: V[], lang: string, region?: string): V | null {
  const norm = (l: string) => l.replace('_', '-').toLowerCase();
  const base = baseLanguage(lang);
  const want = region ? `${base}-${region.toLowerCase()}` : norm(lang);
  const score = (v: V) => {
    const l = norm(v.lang);
    if (baseLanguage(l) !== base) return -1;
    return (l === want ? 4 : 0) + (v.localService ? 2 : 0) + (v.default ? 1 : 0);
  };
  let best: V | null = null;
  let bestScore = -1;
  for (const v of voices) {
    const s = score(v);
    if (s > bestScore) [best, bestScore] = [v, s];
  }
  return bestScore >= 0 ? best : null;
}

/** The languages voice guidance can offer on this phone: English (if it has an English voice) and the campus's language. */
export function voiceChoices<V extends VoiceInfo>(voices: V[], campusLanguage?: string): Array<{ lang: string; label: string; voice: V }> {
  const out: Array<{ lang: string; label: string; voice: V }> = [];
  const region = campusLanguage?.split('-')[1];
  const english = pickVoice(voices, 'en', region === 'IN' ? 'IN' : undefined);
  if (english) out.push({ lang: 'en', label: 'English', voice: english });
  if (campusLanguage && baseLanguage(campusLanguage) !== 'en' && hasPhrases(campusLanguage)) {
    const local = pickVoice(voices, campusLanguage);
    if (local) out.push({ lang: campusLanguage, label: VOICE_LANGUAGES[baseLanguage(campusLanguage)], voice: local });
  }
  return out;
}
