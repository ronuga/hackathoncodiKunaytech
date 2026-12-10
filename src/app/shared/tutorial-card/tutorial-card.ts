import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { AssistantTutorial } from '../../core/assistant/assistant';
import { VoiceService } from '../../core/voice/voice.service';

const pathOf = (path: string) => path.split('?')[0];
const queryOf = (path: string) => {
  const query = path.split('?')[1];
  return query ? Object.fromEntries(new URLSearchParams(query)) : null;
};

@Component({
  selector: 'app-tutorial-card',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: block;
    }
    .bar {
      height: 6px;
      border-radius: 999px;
      background: #eef0ee;
      overflow: hidden;
    }
    .bar > span {
      display: block;
      height: 100%;
      background: #1f7a55;
      transition: width 0.25s ease;
    }
    .num {
      width: 30px;
      height: 30px;
      flex: none;
      display: flex;
      align-items: center;
      justify-content: center;
      border-radius: 999px;
      font-size: 13px;
      font-weight: 700;
    }
  `,
  template: `
    @let t = tutorial();
    <section class="flex flex-col gap-4 rounded-[26px] bg-white p-5 ring-[1.5px] ring-[#eef0ee]">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="flex min-w-0 flex-col gap-0.5">
          <span class="text-[11px] font-bold tracking-[0.1em] text-forest uppercase"
            >Tutorial · {{ t.category }} · {{ t.minutes }} min</span
          >
          <h2 class="text-xl font-bold tracking-[-0.02em]">{{ t.title }}</h2>
        </div>
        <div class="flex gap-2">
          <button
            type="button"
            (click)="listen()"
            class="flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-bold shadow-[inset_0_0_0_1.5px_#e3e7e4]"
            [attr.aria-pressed]="speaking()"
          >
            {{ speaking() ? 'Detener' : 'Escúchalo' }}
          </button>
          <button
            type="button"
            (click)="all.set(!all())"
            class="h-9 cursor-pointer rounded-full px-3.5 text-xs font-bold shadow-[inset_0_0_0_1.5px_#e3e7e4]"
          >
            {{ all() ? 'Paso a paso' : 'Ver todos' }}
          </button>
        </div>
      </div>

      @if (all()) {
        <ol class="flex flex-col gap-3">
          @for (s of t.steps; track $index) {
            <li class="flex gap-3">
              <span class="num bg-ink text-mint">{{ $index + 1 }}</span>
              <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                <span class="text-sm font-bold">{{ s.title }}</span>
                <span class="text-sm text-muted">{{ s.detail }}</span>
              </span>
              @if (s.path) {
                <a
                  [routerLink]="path(s.path)"
                  [queryParams]="query(s.path)"
                  class="flex h-8 flex-none items-center self-start rounded-full bg-soft px-3 text-xs font-bold"
                  >Ir</a
                >
              }
            </li>
          }
        </ol>
      } @else {
        @let s = t.steps[step()];
        <div class="flex flex-col gap-3">
          <div class="flex items-center justify-between text-xs font-semibold text-muted">
            <span>Paso {{ step() + 1 }} de {{ t.steps.length }}</span>
            @if (done()) {
              <span class="font-bold text-forest">¡Listo!</span>
            }
          </div>
          <div class="bar" aria-hidden="true">
            <span [style.width.%]="((step() + 1) / t.steps.length) * 100"></span>
          </div>
          <div class="flex gap-3 rounded-2xl bg-soft p-4">
            <span class="num bg-ink text-mint">{{ step() + 1 }}</span>
            <span class="flex min-w-0 flex-1 flex-col gap-1">
              <span class="text-base font-bold">{{ s.title }}</span>
              <span class="text-sm leading-relaxed text-muted">{{ s.detail }}</span>
            </span>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              (click)="go(-1)"
              [disabled]="step() === 0"
              class="h-10 cursor-pointer rounded-full px-4 text-sm font-bold shadow-[inset_0_0_0_1.5px_#e3e7e4] disabled:opacity-40"
            >
              Anterior
            </button>
            @if (s.path) {
              <a
                [routerLink]="path(s.path)"
                [queryParams]="query(s.path)"
                class="flex h-10 items-center rounded-full bg-soft px-4 text-sm font-bold"
                >Hacerlo ahora →</a
              >
            }
            <button
              type="button"
              (click)="go(1)"
              [disabled]="done()"
              class="ml-auto h-10 cursor-pointer rounded-full bg-ink px-5 text-sm font-bold text-white disabled:opacity-40"
            >
              {{ step() === t.steps.length - 2 ? 'Último paso' : 'Siguiente' }}
            </button>
          </div>
        </div>
      }

      @if (t.tips.length) {
        <div
          class="flex flex-col gap-1.5 rounded-2xl bg-[#fff4d6] px-4 py-3 text-sm text-[#6b4a00]"
        >
          <span class="text-[11px] font-bold tracking-[0.08em] uppercase">Consejos</span>
          @for (tip of t.tips; track tip) {
            <span>· {{ tip }}</span>
          }
        </div>
      }

      @if (t.link) {
        <a
          [routerLink]="path(t.link.path)"
          [queryParams]="query(t.link.path)"
          class="flex h-11 items-center justify-center rounded-[14px] bg-mint text-sm font-bold text-ink"
          >{{ t.link.label }} →</a
        >
      }
    </section>
  `,
})
export class TutorialCard {
  private readonly voice = inject(VoiceService);
  readonly tutorial = input.required<AssistantTutorial>();
  protected readonly step = signal(0);
  protected readonly all = signal(false);
  protected readonly speaking = signal(false);
  protected readonly done = computed(() => this.step() >= this.tutorial().steps.length - 1);
  protected readonly path = pathOf;
  protected readonly query = queryOf;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      if (this.speaking()) this.voice.stop();
    });
  }

  protected go(delta: number): void {
    const last = this.tutorial().steps.length - 1;
    this.step.update((s) => Math.min(last, Math.max(0, s + delta)));
    if (this.speaking()) this.readStep();
  }

  protected listen(): void {
    if (this.speaking()) {
      this.voice.stop();
      this.speaking.set(false);
      return;
    }
    this.speaking.set(true);
    if (this.all()) {
      const t = this.tutorial();
      this.voice.read(
        [t.title, ...t.steps.map((s, i) => `Paso ${i + 1}. ${s.title}. ${s.detail}`)].join(' '),
      );
    } else this.readStep();
  }

  private readStep(): void {
    const s = this.tutorial().steps[this.step()];
    this.voice.read(`Paso ${this.step() + 1}. ${s.title}. ${s.detail}`);
  }
}
