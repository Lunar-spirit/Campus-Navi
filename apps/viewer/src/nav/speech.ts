// speech.ts — voice guidance: says one sentence with the phone's own voice (Web Speech API). Loaded only
// once voice guidance is switched on. A new sentence replaces one still being said.

let current: SpeechSynthesisUtterance | null = null;

/** Says `text` in `lang` with `voiceName` (a voice from voiceChoices), cutting off anything still speaking. */
export function speak(text: string, lang: string, voiceName: string | null, rate = 1): void {
  const synth = window.speechSynthesis;
  if (!synth) return;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  const voice = voiceName ? synth.getVoices().find((v) => v.name === voiceName) : undefined;
  if (voice) u.voice = voice;
  u.lang = voice?.lang ?? lang;
  u.rate = rate;
  current = u;
  synth.speak(u);
}

/** Stops speaking. */
export function hush(): void {
  if (current) window.speechSynthesis?.cancel();
  current = null;
}
