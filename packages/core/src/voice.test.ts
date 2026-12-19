import { describe, expect, it } from 'vitest';
import { sampleFloors, sampleManifest } from '../samples/sample';
import { buildCampus, nodeKey } from './campus';
import { planJourney } from './journey';
import { pickVoice, speakableEnglish, voiceChoices, voiceText } from './voice';
import type { Step } from './steps';

const campus = buildCampus(sampleManifest, sampleFloors);

describe('voice text', () => {
  const walk: Step = {
    text: 'Walk straight 24 m, then turn left after the water cooler',
    distanceM: 24,
    endNodeId: 'x',
    nodeIds: [],
    endAction: 'left',
    parts: { walkM: 24, after: 'water cooler', then: 'left' },
  };

  it('English: the screen sentence with units said in full', () => {
    expect(voiceText(walk)).toBe('Walk straight 24 metres, then turn left after the water cooler');
    expect(speakableEnglish('Walk straight 1 m. Room 214 is on your right.')).toBe('Walk straight 1 metre. Room 214 is on your right.');
  });

  it('Hindi and Kannada from the step’s pieces; names stay as on the map', () => {
    expect(voiceText(walk, 'hi-IN')).toBe('सीधे 24 मीटर चलें, फिर water cooler के बाद बाएँ मुड़ें');
    expect(voiceText(walk, 'kn-IN')).toBe('ನೇರವಾಗಿ 24 ಮೀಟರ್ ನಡೆಯಿರಿ, ನಂತರ water cooler ನಂತರ ಎಡಕ್ಕೆ ತಿರುಗಿ');
    const arrive: Step = { ...walk, endAction: 'arrive', parts: { walkM: 8, arrive: { place: 'Room 214', side: 'right' } } };
    expect(voiceText(arrive, 'kn')).toBe('ನೇರವಾಗಿ 8 ಮೀಟರ್ ನಡೆಯಿರಿ. Room 214 ನಿಮ್ಮ ಬಲಭಾಗದಲ್ಲಿದೆ.');
    expect(voiceText(arrive, 'hi')).toBe('सीधे 8 मीटर चलें. Room 214 आपके दाईं ओर है।');
  });

  it('a language without phrases falls back to English', () => {
    expect(voiceText(walk, 'ta-IN')).toBe(voiceText(walk, 'en'));
  });

  it('every step of a cross-building journey has something to say in each language', () => {
    const j = planJourney(campus, nodeKey('B1-F1', sampleFloors.get('B1-F1')!.rooms[0].doorNodes[0]), nodeKey('B2-F2', sampleFloors.get('B2-F2')!.rooms[0].doorNodes[0]), { now: 0 })!;
    expect(j.steps.some((s) => s.change)).toBe(true);
    for (const lang of ['en', 'hi-IN', 'kn-IN']) {
      for (const s of j.steps) {
        const said = voiceText(s, lang);
        expect(said.length, `${lang}: ${s.text}`).toBeGreaterThan(5);
        expect(said).not.toMatch(/undefined|NaN/);
        if (lang !== 'en') expect(said).not.toMatch(/\bWalk\b|\bturn\b/); // really translated
      }
    }
  });
});

describe('choosing a phone voice', () => {
  const voices = [
    { lang: 'en-US', name: 'US', localService: true, default: true },
    { lang: 'en-IN', name: 'India', localService: true },
    { lang: 'kn_IN', name: 'Kannada (network)', localService: false },
    { lang: 'hi-IN', name: 'Hindi' },
  ];

  it('prefers the campus region, then voices on the phone', () => {
    expect(pickVoice(voices, 'en', 'IN')?.name).toBe('India');
    expect(pickVoice(voices, 'en')?.name).toBe('US');
    expect(pickVoice(voices, 'kn-IN')?.name).toBe('Kannada (network)');
    expect(pickVoice(voices, 'ta-IN')).toBeNull();
  });

  it('offers English plus the local language only when the phone has that voice', () => {
    expect(voiceChoices(voices, 'kn-IN').map((c) => c.lang)).toEqual(['en', 'kn-IN']);
    expect(voiceChoices(voices, 'ta-IN').map((c) => c.lang)).toEqual(['en']);
    expect(voiceChoices(voices.filter((v) => !v.lang.startsWith('kn')), 'kn-IN').map((c) => c.lang)).toEqual(['en']);
    expect(voiceChoices([], 'kn-IN')).toEqual([]);
  });
});
