import { ChangeDetectionStrategy, Component } from '@angular/core';

@Component({
  selector: 'app-pey-credit',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex items-center justify-center gap-1.5 text-[11px] font-semibold text-muted',
  },
  template: `
    <span>Generado con</span>
    <img src="/pey.svg" alt="Pey" width="31" height="14" class="h-3.5 w-auto" />
  `,
})
export class PeyCredit {}
