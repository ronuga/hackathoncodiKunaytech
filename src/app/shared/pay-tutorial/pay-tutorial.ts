import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import type { ChargeMethod } from '../../core/charges/charges.service';
import { QrCode } from '../qr-code/qr-code';

export type TutorialMode = 'interactive' | 'driver' | 'display';

export interface TutorialState {
  index: number;
  finished: boolean;
  playing: boolean;
}

export type TutorialScene =
  'apps' | 'bank' | 'scan' | 'confirm' | 'notify' | 'chat' | 'methods' | 'done';

interface Step {
  scene: TutorialScene;
  title: string;
  hint: string;
  say: string;
}

const msFor = (text: string) => Math.max(3500, text.length * 62);

@Component({
  selector: 'app-pay-tutorial',
  imports: [QrCode],
  templateUrl: './pay-tutorial.html',
  styleUrl: './pay-tutorial.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class PayTutorial {
  readonly method = input<ChargeMethod>('qr');
  readonly amount = input<number | null>(null);
  readonly businessName = input<string | null>(null);
  readonly voice = input(true);
  readonly restart = input(0);
  readonly closeLabel = input('Cerrar');
  readonly mode = input<TutorialMode>('interactive');
  readonly step = input(0);
  readonly done = input(false);
  readonly compact = input(false);

  readonly scene = output<TutorialScene>();
  readonly closed = output<void>();
  readonly state = output<TutorialState>();

  private readonly speech =
    typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
  private esVoice: SpeechSynthesisVoice | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private speakTimer: ReturnType<typeof setTimeout> | undefined;
  private speaking = false;
  private safety: ReturnType<typeof setTimeout> | undefined;
  private run = 0;

  protected readonly index = signal(0);
  protected readonly playing = signal(true);
  protected readonly finished = signal(false);
  protected readonly voiceOn = signal(true);
  protected readonly voiceBlocked = signal(false);
  protected readonly canSpeak = this.speech !== null;
  protected readonly display = computed(() => this.mode() === 'display');
  protected readonly tick = signal(0);
  protected readonly stepMs = signal(4000);

  protected readonly money = computed(() => {
    const amount = this.amount();
    return amount === null
      ? null
      : `$${amount.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  });
  protected readonly demoQr = 'COBRA-DEMO';

  protected readonly steps = computed<Step[]>(() => {
    const money = this.money();
    const who = this.businessName();
    const spokenAmount = this.amount() === null ? null : spoken(this.amount() as number);
    const check = money
      ? `Debe decir ${money}${who ? ` para ${who}` : ''}.`
      : 'Revisa que el monto sea el correcto.';
    const sayCheck = spokenAmount
      ? `Revisa que diga ${spokenAmount}${who ? `, para ${who}` : ''}`
      : 'Revisa que el monto sea el correcto';

    switch (this.method()) {
      case 'push':
        return [
          {
            scene: 'apps',
            title: 'Abre la app de tu banco',
            hint: 'Entra como siempre, con tu huella o tu clave.',
            say: 'Hola. Te mandamos una solicitud de cobro con CoDi. Primero, abre la app de tu banco, como siempre.',
          },
          {
            scene: 'notify',
            title: 'Busca la solicitud de cobro',
            hint: 'Llega como notificación o en la sección CoDi.',
            say: 'Busca la solicitud de cobro CoDi. Llega como notificación, o la encuentras en la sección CoDi.',
          },
          {
            scene: 'confirm',
            title: 'Revisa el monto y acéptala',
            hint: check,
            say: `${sayCheck}, y acéptala. Listo, el pago llega al momento.`,
          },
        ];
      case 'link':
        return [
          {
            scene: 'chat',
            title: 'Abre el link de WhatsApp',
            hint: 'Te lo mandamos en un mensaje.',
            say: 'Hola. Te mandamos un link de pago por WhatsApp. Ábrelo.',
          },
          {
            scene: 'methods',
            title: 'Elige cómo pagar',
            hint: 'Con CoDi desde tu banco o con tarjeta.',
            say: 'Elige cómo quieres pagar: con CoDi desde tu banco, o con tarjeta.',
          },
          {
            scene: 'confirm',
            title: 'Revisa el monto y confirma',
            hint: check,
            say: `${sayCheck}, y confirma. Listo.`,
          },
        ];
      default:
        return [
          {
            scene: 'apps',
            title: 'Abre la app de tu banco',
            hint: 'Entra como siempre, con tu huella o tu clave.',
            say: 'Hola. Te enseño a pagar con CoDi: es gratis y seguro. Primero, abre la app de tu banco, como siempre.',
          },
          {
            scene: 'bank',
            title: 'Toca «CoDi» o «Pagar con QR»',
            hint: 'Suele estar en la pantalla principal o en Transferir.',
            say: 'Toca la opción CoDi, o Pagar con QR. Casi siempre está en la pantalla principal, o en Transferir.',
          },
          {
            scene: 'scan',
            title: 'Apunta la cámara al código',
            hint: 'El código con el logo que tienes enfrente.',
            say: 'Ahora apunta la cámara de tu celular al código que tienes enfrente.',
          },
          {
            scene: 'confirm',
            title: 'Revisa el monto y confirma',
            hint: check,
            say: `${sayCheck}, y confirma. Listo, el pago llega al momento.`,
          },
        ];
    }
  });

  protected readonly current = computed(() => this.steps()[this.index()]);
  protected readonly shownScene = computed<TutorialScene>(() =>
    this.finished() ? 'done' : this.current().scene,
  );

  constructor() {
    if (this.speech) {
      this.pickVoice();
      this.speech.addEventListener('voiceschanged', () => this.pickVoice());
    }
    effect(() => {
      this.restart();
      this.method();
      untracked(() => {
        if (this.mode() === 'display') return;
        this.voiceOn.set(this.voice() && this.canSpeak);
        this.goTo(0);
      });
    });
    effect(() => {
      if (this.mode() !== 'display') return;
      const step = Math.min(Math.max(this.step(), 0), this.steps().length - 1);
      const done = this.done();
      untracked(() => {
        this.stop();
        this.index.set(step);
        this.finished.set(done);
        this.playing.set(false);
      });
    });
    effect(() => this.scene.emit(this.shownScene()));
    effect(() =>
      this.state.emit({ index: this.index(), finished: this.finished(), playing: this.playing() }),
    );
    inject(DestroyRef).onDestroy(() => this.stop());
  }

  protected toggle(): void {
    if (this.finished()) {
      this.goTo(0);
    } else if (this.playing()) {
      this.playing.set(false);
      this.stop();
    } else {
      this.playing.set(true);
      this.play();
    }
  }

  protected next(): void {
    if (this.index() < this.steps().length - 1) this.goTo(this.index() + 1);
    else this.finish();
  }

  protected back(): void {
    this.goTo(Math.max(0, this.index() - 1));
  }

  protected toggleVoice(): void {
    const on = !this.voiceOn();
    this.voiceOn.set(on);
    this.voiceBlocked.set(false);
    if (this.playing()) this.play();
    else if (!on) this.stop();
  }

  protected unlockVoice(): void {
    this.voiceBlocked.set(false);
    this.voiceOn.set(true);
    this.playing.set(true);
    this.play();
  }

  protected goTo(index: number): void {
    this.finished.set(false);
    this.index.set(index);
    this.playing.set(true);
    this.play();
  }

  private finish(): void {
    this.stop();
    this.finished.set(true);
    this.playing.set(false);
  }

  private play(): void {
    this.stop();
    const run = ++this.run;
    const step = this.current();
    const ms = msFor(step.say);
    this.stepMs.set(ms);
    this.tick.update((n) => n + 1);

    const done = () => {
      if (run !== this.run || !this.playing()) return;
      clearTimeout(this.safety);
      this.timer = setTimeout(() => run === this.run && this.next(), 900);
    };

    if (!this.voiceOn() || !this.speech) {
      this.timer = setTimeout(done, ms);
      return;
    }
    const utterance = new SpeechSynthesisUtterance(step.say);
    utterance.lang = 'es-MX';
    utterance.rate = 0.95;
    if (this.esVoice) utterance.voice = this.esVoice;
    utterance.onend = () => {
      this.speaking = false;
      done();
    };
    this.safety = setTimeout(done, ms + 6000);
    utterance.onerror = (event) => {
      this.speaking = false;
      if (run !== this.run) return;
      if (event.error === 'not-allowed') this.voiceBlocked.set(true);
      this.timer = setTimeout(done, ms);
    };
    this.speakTimer = setTimeout(() => {
      if (run !== this.run) return;
      this.speaking = true;
      this.speech?.speak(utterance);
    }, 120);
  }

  private stop(): void {
    this.run++;
    clearTimeout(this.timer);
    clearTimeout(this.safety);
    clearTimeout(this.speakTimer);
    if (this.speaking) {
      this.speaking = false;
      this.speech?.cancel();
    }
  }

  private pickVoice(): void {
    const voices = this.speech?.getVoices() ?? [];
    this.esVoice =
      voices.find((v) => v.lang.toLowerCase() === 'es-mx') ??
      voices.find((v) => v.lang.toLowerCase().startsWith('es')) ??
      null;
  }
}

function spoken(amount: number): string {
  const pesos = Math.floor(amount);
  const cents = Math.round((amount - pesos) * 100);
  const base = `${pesos.toLocaleString('es-MX')} ${pesos === 1 ? 'peso' : 'pesos'}`;
  return cents ? `${base} con ${cents} centavos` : base;
}
