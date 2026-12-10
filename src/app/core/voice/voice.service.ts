import { Injectable, signal } from '@angular/core';

const STORAGE_KEY = 'cobra.voz';
const VOICE_KEY = 'cobra.voz.nombre';

export interface VoiceOption {
  name: string;
  lang: string;
  natural: boolean;
}

export function voiceScore(voice: Pick<SpeechSynthesisVoice, 'name' | 'lang'>): number {
  const name = voice.name.toLowerCase();
  const lang = voice.lang.toLowerCase().replace('_', '-');
  if (!lang.startsWith('es')) return -1;
  let score = 0;
  if (/natural|neural|online/.test(name)) score += 100;
  else if (name.includes('google')) score += 60;
  if (lang === 'es-mx') score += 30;
  else if (lang === 'es-us' || lang === 'es-419') score += 20;
  else score += 10;
  if (/dalia|jorge|paloma/.test(name)) score += 5;
  return score;
}

function isNatural(name: string): boolean {
  return /natural|neural|online|google/i.test(name);
}

@Injectable({ providedIn: 'root' })
export class VoiceService {
  private readonly speech =
    typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
  private readonly Utterance =
    typeof SpeechSynthesisUtterance !== 'undefined' ? SpeechSynthesisUtterance : null;

  private voice: SpeechSynthesisVoice | null = null;
  private all: SpeechSynthesisVoice[] = [];

  readonly voices = signal<VoiceOption[]>([]);
  readonly current = signal<string | null>(null);
  readonly chosen = signal<string | null>(this.readChosen());

  readonly supported = this.speech !== null && this.Utterance !== null;
  readonly enabled = signal(this.supported && this.readPreference());

  constructor() {
    if (!this.speech) return;
    this.pickVoice();
    this.speech.addEventListener('voiceschanged', () => this.pickVoice());
  }

  toggle(): boolean {
    if (!this.supported) return false;

    const next = !this.enabled();
    this.enabled.set(next);
    this.writePreference(next);

    if (next) {
      this.speak('Voz activada. Te avisaré en voz alta cuando recibas un cobro.');
    } else {
      this.speech?.cancel();
    }
    return next;
  }

  select(name: string | null): void {
    this.chosen.set(name);
    try {
      if (name) localStorage.setItem(VOICE_KEY, name);
      else localStorage.removeItem(VOICE_KEY);
    } catch {}
    this.pickVoice();
  }

  preview(): void {
    if (!this.supported) return;
    this.speak('Hola, soy Cobra. Te pagaron 250 pesos de Ana Torres.');
  }

  read(text: string): void {
    if (!this.supported) return;
    this.speak(text);
  }

  stop(): void {
    this.speech?.cancel();
  }

  announce(text: string): void {
    if (!this.enabled() || !this.supported) return;
    this.speak(text);
  }

  private speak(text: string): void {
    if (!this.speech || !this.Utterance) return;

    if (this.speech.speaking || this.speech.pending) this.speech.cancel();

    const utterance = new this.Utterance(text);
    utterance.lang = this.voice?.lang ?? 'es-MX';
    utterance.rate = 1;
    utterance.pitch = 1;
    if (this.voice) utterance.voice = this.voice;

    this.speech.speak(utterance);
  }

  private pickVoice(): void {
    this.all = (this.speech?.getVoices() ?? [])
      .filter((voice) => voiceScore(voice) >= 0)
      .sort((a, b) => voiceScore(b) - voiceScore(a));
    this.voices.set(
      this.all.map((voice) => ({
        name: voice.name,
        lang: voice.lang,
        natural: isNatural(voice.name),
      })),
    );
    const wanted = this.chosen();
    this.voice = this.all.find((voice) => voice.name === wanted) ?? this.all.at(0) ?? null;
    this.current.set(this.voice?.name ?? null);
  }

  private readChosen(): string | null {
    try {
      return localStorage.getItem(VOICE_KEY);
    } catch {
      return null;
    }
  }

  private readPreference(): boolean {
    try {
      return localStorage.getItem(STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  private writePreference(enabled: boolean): void {
    try {
      if (enabled) {
        localStorage.setItem(STORAGE_KEY, '1');
      } else {
        localStorage.removeItem(STORAGE_KEY);
      }
    } catch {}
  }
}
