import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';

export interface SetupStep {
  id: string;
  label: string;
  hint: string;
  done: boolean;
  link: string | (string | number)[];
  queryParams?: Record<string, string>;
}

@Component({
  selector: 'app-setup-steps',
  imports: [RouterLink],
  templateUrl: './setup-steps.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class SetupSteps {
  readonly steps = input.required<SetupStep[]>();
  readonly businessName = input('tu negocio');
  protected readonly expanded = signal(false);

  protected toggle(): void {
    this.expanded.update((open) => !open);
  }

  protected readonly doneCount = computed(() => this.steps().filter((step) => step.done).length);
  protected readonly nextStep = computed(() => this.steps().find((step) => !step.done) ?? null);
  protected readonly dash = 2 * Math.PI * 15.5;
  protected readonly offset = computed(
    () => this.dash * (1 - this.doneCount() / Math.max(1, this.steps().length)),
  );

  protected isNext(step: SetupStep): boolean {
    return this.nextStep()?.id === step.id;
  }
}
