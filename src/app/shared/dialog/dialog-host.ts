import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  effect,
  inject,
  viewChild,
} from '@angular/core';
import { DialogService } from './dialog.service';

@Component({
  selector: 'app-dialog-host',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'onEscape()' },
  template: `
    @if (dialog.open(); as d) {
      <div class="dialog-backdrop" (click)="dialog.close(false)">
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="app-dialog-title"
          [attr.aria-describedby]="d.message ? 'app-dialog-message' : null"
          (click)="$event.stopPropagation()"
          class="dialog-card"
        >
          <div class="flex items-start gap-3.5">
            <span
              class="dialog-icon flex flex-none items-center justify-center rounded-full"
              [class]="d.danger ? 'bg-[#fde8e6] text-[#a8322a]' : 'bg-[#dcfbee] text-forest'"
            >
              @if (d.danger) {
                <svg
                  class="size-5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path
                    d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"
                  />
                </svg>
              } @else {
                <svg
                  class="size-5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.2"
                  stroke-linecap="round"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 11v5M12 8h.01" />
                </svg>
              }
            </span>
            <div class="flex min-w-0 flex-col gap-1 pt-0.5">
              <h2 id="app-dialog-title" class="dialog-title font-bold">
                {{ d.title }}
              </h2>
              @if (d.message) {
                <p id="app-dialog-message" class="dialog-message text-muted">
                  {{ d.message }}
                </p>
              }
            </div>
          </div>

          <div class="dialog-actions">
            <button
              #primary
              type="button"
              (click)="dialog.close(true)"
              class="dialog-button text-white"
              [style.background-color]="d.danger ? '#a8322a' : '#0b0d0c'"
            >
              {{ d.confirmText || 'Aceptar' }}
            </button>
            <button
              type="button"
              (click)="dialog.close(false)"
              class="dialog-button bg-soft text-ink"
            >
              {{ d.cancelText || 'Cancelar' }}
            </button>
          </div>
        </div>
      </div>
    }
  `,
  styles: `
    .dialog-backdrop {
      position: fixed;
      inset: 0;
      z-index: 100;
      display: flex;
      align-items: flex-end;
      justify-content: center;
      background: rgb(11 13 12 / 0.4);
      backdrop-filter: blur(2px);
      animation: dialog-fade 160ms ease-out;
    }
    .dialog-card {
      display: flex;
      flex-direction: column;
      gap: 20px;
      width: 100%;
      max-width: 400px;
      padding: 24px 24px 32px;
      border-radius: 28px 28px 0 0;
      background: #ffffff;
      box-shadow: 0 25px 50px -12px rgb(0 0 0 / 0.25);
      animation: dialog-pop 200ms cubic-bezier(0.2, 0.9, 0.3, 1.2);
    }
    .dialog-icon {
      width: 44px;
      height: 44px;
    }
    .dialog-title {
      font-size: 18px;
      line-height: 1.25;
      letter-spacing: -0.02em;
    }
    .dialog-message {
      font-size: 13px;
      line-height: 1.4;
    }
    .dialog-actions {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .dialog-button {
      width: 100%;
      height: 48px;
      border-radius: 16px;
      font-size: 14px;
      font-weight: 700;
      cursor: pointer;
    }
    @media (min-width: 640px) {
      .dialog-backdrop {
        align-items: center;
        padding: 20px;
      }
      .dialog-card {
        max-width: 520px;
        gap: 28px;
        padding: 36px;
        border-radius: 32px;
      }
      .dialog-icon {
        width: 56px;
        height: 56px;
      }
      .dialog-icon svg {
        width: 26px;
        height: 26px;
      }
      .dialog-title {
        font-size: 24px;
      }
      .dialog-message {
        margin-top: 4px;
        font-size: 15px;
        line-height: 1.5;
      }
      .dialog-actions {
        flex-direction: row-reverse;
        gap: 12px;
      }
      .dialog-button {
        flex: 1;
        height: 54px;
        border-radius: 18px;
        font-size: 15px;
      }
    }
    @keyframes dialog-fade {
      from {
        opacity: 0;
      }
    }
    @keyframes dialog-pop {
      from {
        opacity: 0;
        transform: translateY(16px) scale(0.97);
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .dialog-backdrop,
      .dialog-card {
        animation: none;
      }
    }
  `,
})
export class DialogHost {
  protected readonly dialog = inject(DialogService);
  private readonly primary = viewChild<ElementRef<HTMLButtonElement>>('primary');

  constructor() {
    effect(() => {
      const button = this.primary();
      if (button) queueMicrotask(() => button.nativeElement.focus());
    });
  }

  protected onEscape(): void {
    if (this.dialog.open()) this.dialog.close(false);
  }
}
