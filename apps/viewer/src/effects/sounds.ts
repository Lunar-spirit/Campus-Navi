// sounds.ts — quiet tones made on the spot (no sound files). Phones only allow sound after a touch: before that
// nothing is heard, and nothing is stored up for later.
export type Sound = 'turn' | 'floor' | 'arrive' | 'achievement';

const NOTES: Record<Sound, number[]> = { turn: [660], floor: [440, 554], arrive: [523, 659, 784], achievement: [784, 988] }; // Hz, one after the other
const STEP_S = 0.11;
const TAIL_S = 0.35;
let audio: AudioContext | null = null;

/** Starting the sound engine takes a moment: done while nothing moves, so the first tone doesn't hold up a frame. */
export function warmUp(): void {
  if (typeof AudioContext === 'undefined' || !(navigator as { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive) return;
  audio ??= new AudioContext();
}

export function play(sound: Sound, volume: number): void {
  if (volume <= 0 || typeof AudioContext === 'undefined' || !(navigator as { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive) return;
  audio ??= new AudioContext();
  void audio.resume();
  NOTES[sound].forEach((hz, i) => {
    const at = audio!.currentTime + i * STEP_S;
    const tone = audio!.createOscillator();
    const gain = audio!.createGain();
    tone.type = 'sine';
    tone.frequency.value = hz;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(volume, at + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + TAIL_S);
    tone.connect(gain).connect(audio!.destination);
    tone.start(at);
    tone.stop(at + TAIL_S);
  });
}
