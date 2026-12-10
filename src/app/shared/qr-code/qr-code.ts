import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { qrMatrix } from '../../core/pey/qr-matrix';
import { placeDots } from '../../core/profiles/dots-logo';

@Component({
  selector: 'app-qr-code',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    @if (matrix(); as m) {
      <svg
        [attr.viewBox]="'0 0 ' + m.size + ' ' + m.size"
        class="block size-full"
        shape-rendering="crispEdges"
        role="img"
        [attr.aria-label]="label()"
      >
        <path [attr.d]="m.path" fill="#0b0d0c" />
        <rect
          [attr.x]="box().at"
          [attr.y]="box().at"
          [attr.width]="box().side"
          [attr.height]="box().side"
          fill="#fff"
        />
        @if (logoUrl(); as src) {
          <image
            [attr.href]="src"
            [attr.x]="box().at + 0.5"
            [attr.y]="box().at + 0.5"
            [attr.width]="box().side - 1"
            [attr.height]="box().side - 1"
            preserveAspectRatio="xMidYMid meet"
          />
        } @else if (logoName()) {
          @for (dot of dots(); track $index) {
            <circle
              [attr.cx]="dot.cx"
              [attr.cy]="dot.cy"
              [attr.r]="dot.r"
              [attr.fill]="dot.on ? '#0b0d0c' : '#e4e8e6'"
              shape-rendering="geometricPrecision"
            />
          }
        } @else {
          <svg
            [attr.x]="box().at + 0.5"
            [attr.y]="box().at + 0.5"
            [attr.width]="box().side - 1"
            [attr.height]="box().side - 1"
            viewBox="0 0 64 64"
          >
            <rect width="64" height="64" rx="14" fill="#0b0d0c" />
            <path
              d="M41 22a14 14 0 1 0 0 20"
              fill="none"
              stroke="#fff"
              stroke-width="7"
              stroke-linecap="round"
            />
            <circle cx="45" cy="32" r="5" fill="#5ef2b6" />
          </svg>
        }
      </svg>
    }
  `,
})
export class QrCode {
  readonly text = input.required<string>();
  readonly logoName = input<string | null>(null);
  readonly logoUrl = input<string | null>(null);
  readonly label = input('QR de cobro CoDi');

  protected readonly matrix = computed(() => (this.text() ? qrMatrix(this.text()) : null));
  protected readonly box = computed(() => {
    const size = this.matrix()?.size ?? 0;
    const side = Math.round(size * 0.22) | 1;
    return { side, at: (size - side) / 2 };
  });
  protected readonly dots = computed(() =>
    placeDots(this.logoName() ?? '', this.box().at, this.box().side),
  );
}
