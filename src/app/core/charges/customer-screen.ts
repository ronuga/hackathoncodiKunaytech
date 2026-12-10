const SCREEN_WINDOW = 'cobra-pantalla-cliente';

export function openCustomerScreen(): void {
  const width = Math.min(1280, screen.availWidth);
  const height = Math.min(800, screen.availHeight);
  const win = window.open(
    '/pantalla-cliente',
    SCREEN_WINDOW,
    `popup,width=${width},height=${height}`,
  );
  win?.focus();
}

export type ScreenMessage =
  | { type: 'tutorial'; chargeId: string; index: number; finished: boolean }
  | { type: 'tutorial-off' }
  | { type: 'hello' }
  | { type: 'alive' }
  | { type: 'bye' }
  | { type: 'ping' };

const CHANNEL = 'cobra-pantalla-cliente';

export function screenChannel(): BroadcastChannel | null {
  return typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);
}
