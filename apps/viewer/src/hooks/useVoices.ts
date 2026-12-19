// useVoices — the voice guidance languages this phone can speak: English, plus the campus's own language
// when the phone has a voice for it (voices load a moment after the page on some phones).
import { useEffect, useState } from 'react';
import { voiceChoices } from '@campus-nav/core';

export interface VoiceChoice {
  lang: string;
  label: string;
  voiceName: string;
}

export function useVoices(campusLanguage: string | undefined): VoiceChoice[] | null {
  const read = (): VoiceChoice[] | null => {
    const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
    if (!synth) return null; // this browser can't speak
    return voiceChoices(synth.getVoices(), campusLanguage).map((c) => ({ lang: c.lang, label: c.label, voiceName: c.voice.name }));
  };
  const [choices, setChoices] = useState(read);
  useEffect(() => {
    const synth = window.speechSynthesis;
    if (!synth) return;
    const update = () => setChoices(read());
    synth.addEventListener?.('voiceschanged', update);
    update();
    return () => synth.removeEventListener?.('voiceschanged', update);
  }, [campusLanguage]); // eslint-disable-line react-hooks/exhaustive-deps
  return choices;
}
