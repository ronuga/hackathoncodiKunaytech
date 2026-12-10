import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import {
  type Charge,
  type ChargeMethod,
  ChargesService,
  type ShareKind,
} from '../../../core/charges/charges.service';
import {
  type ScreenMessage,
  openCustomerScreen,
  screenChannel,
} from '../../../core/charges/customer-screen';
import { PeyAccountService } from '../../../core/pey/pey-account.service';
import { qrMatrix, qrPng } from '../../../core/pey/qr-matrix';
import { ProfilesService } from '../../../core/profiles/profiles.service';
import {
  type CobrarPromotion,
  PromotionsService,
  cobrarDiscount,
} from '../../../core/promotions/promotions';
import { VoiceService } from '../../../core/voice/voice.service';
import { ProfileSwitcher } from '../../../shared/profile-switcher/profile-switcher';
import { PayTutorial, type TutorialState } from '../../../shared/pay-tutorial/pay-tutorial';
import { PaidLoyalty } from '../../../shared/paid-loyalty/paid-loyalty';
import { PeyCredit } from '../../../shared/pey-credit/pey-credit';
import { QrCode } from '../../../shared/qr-code/qr-code';

type Phase = 'edit' | 'creating' | 'waiting' | 'paid' | 'expired';
type Sheet = 'menu' | 'mine' | 'push' | 'whatsapp';

interface Expiry {
  label: string;
  seconds: number;
}

const POLL_MS = 2500;
const MAX_INT_DIGITS = 6;

@Component({
  selector: 'app-cobrar',
  imports: [
    RouterLink,
    NgTemplateOutlet,
    ProfileSwitcher,
    QrCode,
    PeyCredit,
    PayTutorial,
    PaidLoyalty,
  ],
  styles: `
    @media (max-width: 1023.98px) {
      .charging-hide {
        display: none !important;
      }
      .charging-card {
        flex-direction: column;
        align-items: stretch;
        gap: 14px;
        padding: 18px;
      }
      .charging-card .qr-frame {
        align-self: center;
        padding: 12px;
        border-radius: 22px;
      }
      .charging-card .qr-box {
        width: min(72vw, 320px);
        height: min(72vw, 320px);
      }
      .charging-card .qr-status {
        align-items: center;
        text-align: center;
      }
      .charging-card .qr-status > * {
        align-self: center;
      }
    }
    @keyframes voice-bar {
      0%,
      100% {
        transform: scaleY(0.35);
      }
      50% {
        transform: scaleY(1);
      }
    }
    .voice-bar {
      animation: voice-bar 1s ease-in-out infinite;
    }
    .menu-item {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 10px;
      border-radius: 18px;
      text-align: left;
      font-size: 15px;
      cursor: pointer;
      box-shadow: 0 0 0 1.5px #eef0ee;
    }
    .menu-item:hover {
      background: #f4f6f5;
    }
    .menu-item:disabled {
      cursor: not-allowed;
      opacity: 0.45;
    }
    .menu-icon {
      display: flex;
      flex: none;
      align-items: center;
      justify-content: center;
      width: 42px;
      height: 42px;
      border-radius: 12px;
      background: #f4f6f5;
    }
    @media (prefers-reduced-motion: reduce) {
      .voice-bar {
        animation: none;
      }
    }
  `,
  templateUrl: './cobrar.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'onKeydown($event)' },
})
export class Cobrar {
  private readonly auth = inject(AuthService);
  private readonly pey = inject(PeyAccountService);
  private readonly charges = inject(ChargesService);
  private readonly voice = inject(VoiceService);
  private readonly router = inject(Router);
  private readonly backTo = (() => {
    const value = inject(ActivatedRoute).snapshot.queryParamMap.get('volver');
    return value && /^\/negocios\/[A-Za-z0-9_-]+\/inicio$/.test(value) ? value : null;
  })();
  protected readonly business = inject(ProfilesService).activeBusiness;
  private readonly promotionsApi = inject(PromotionsService);

  protected readonly promos = signal<CobrarPromotion[]>([]);
  protected readonly promoId = signal<string | null>(null);
  protected readonly promoOpen = signal(false);
  protected readonly promoChoice = signal<string | null>(null);
  protected readonly pending = signal<{ method: ChargeMethod; phone?: string } | null>(null);
  protected readonly codeOpen = signal(false);
  protected readonly code = signal('');
  protected readonly charging = computed(() => !!this.charge() && this.phase() !== 'edit');
  protected readonly promo = computed(
    () => this.promos().find((p) => p.id === this.promoId()) ?? null,
  );
  protected readonly applicablePromos = computed(() => {
    const cents = Math.round(this.amount() * 100);
    return this.promos().filter((promo) => cents >= promo.minCents);
  });
  protected readonly pendingLabel = computed(() => {
    switch (this.pending()?.method) {
      case 'push':
        return 'Mandar a su celular';
      case 'link':
        return 'Crear link de pago';
      default:
        return 'Generar QR';
    }
  });
  protected readonly discountCents = computed(() => {
    const promo = this.promo();
    return promo ? cobrarDiscount(promo, Math.round(this.amount() * 100)) : 0;
  });
  protected readonly finalCents = computed(
    () => Math.round(this.amount() * 100) - this.discountCents(),
  );
  protected readonly applied = signal<{ name: string; originalCents: number } | null>(null);

  protected readonly user = this.auth.user;
  protected readonly demo = this.auth.demo;
  protected readonly account = this.pey.account;
  protected readonly peyConnected = computed(
    () => this.account()?.connected === true || this.teamCharge(),
  );
  protected readonly teamCharge = computed(() => {
    const role = this.business()?.role;
    return !!role && role !== 'owner';
  });
  protected readonly voiceOn = this.voice.enabled;

  protected readonly keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'];
  protected readonly quick = [50, 100, 200, 500];
  protected readonly expiries: Expiry[] = [
    { label: '15 min', seconds: 15 * 60 },
    { label: '1 h', seconds: 60 * 60 },
    { label: '24 h', seconds: 24 * 60 * 60 },
    { label: 'Sin límite', seconds: 0 },
  ];
  protected readonly steps = [
    { title: 'Abre su banco', hint: 'La app de siempre' },
    { title: 'Escanea el QR', hint: 'Ve monto y concepto' },
    { title: 'Confirma', hint: 'Tu pantalla lo dice' },
  ];

  protected readonly mobileBtn =
    'flex h-[54px] w-full cursor-pointer items-center justify-center gap-2 rounded-[18px] bg-ink text-[15px] font-bold text-white transition disabled:cursor-not-allowed disabled:opacity-40';
  protected readonly desktopBtn =
    'flex h-14 w-full cursor-pointer items-center justify-center gap-2 rounded-[18px] bg-mint text-[17px] font-bold text-ink transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-40';
  protected readonly desktopBtnSoft =
    'flex h-14 w-full cursor-pointer items-center justify-center rounded-[18px] border-[1.5px] border-line bg-white text-[15px] font-bold text-ink transition hover:bg-soft';

  protected readonly raw = signal('');
  protected readonly concept = signal('');
  protected readonly ref = signal('');
  protected readonly expiry = signal(this.expiries[0]);
  protected readonly phase = signal<Phase>('edit');
  protected readonly error = signal('');
  protected readonly peyHelp = signal(false);
  protected readonly charge = signal<Charge | null>(null);
  protected readonly sheet = signal<Sheet | null>(null);
  protected readonly phone = signal('');
  protected readonly sheetError = signal('');
  protected readonly copied = signal(false);
  protected readonly guide = signal<{ chargeId: string; run: number } | null>(null);
  private guideRun = 0;
  private guideState: TutorialState | null = null;
  private readonly screen = screenChannel();
  protected readonly screenActive = signal(false);
  private screenTimer: ReturnType<typeof setTimeout> | undefined;
  protected readonly autoTutorial = signal(false);
  protected readonly paidAt = signal<number | null>(null);
  private readonly now = signal(Date.now());

  protected readonly amount = computed(() => Number(this.raw() || '0'));
  protected readonly amountText = computed(() => {
    const [int, dec] = (this.raw() || '0').split('.');
    const pretty = Number(int || '0').toLocaleString('es-MX');
    return dec === undefined ? pretty : `${pretty}.${dec}`;
  });
  protected readonly amountMoney = computed(() =>
    this.amount().toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  );
  protected readonly method = computed(() => this.charge()?.method ?? 'qr');
  protected readonly whatsappUrl = computed(() => {
    const charge = this.charge();
    if (!charge?.linkUrl) return null;
    const who = charge.business?.name ? ` a ${charge.business.name}` : '';
    const concept =
      charge.concept && charge.concept !== charge.business?.name ? ` (${charge.concept})` : '';
    const text = `Hola, aquí está tu link para pagar $${this.amountMoney()}${who}${concept}: ${charge.linkUrl}`;
    const phone = this.phone().length === 10 ? `52${this.phone()}` : '';
    return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
  });
  protected readonly customerUrlIsLocal = computed(() =>
    /^https?:\/\/(localhost|127\.|\[::1\])/.test(this.charge()?.customerUrl ?? ''),
  );
  protected readonly phoneValid = computed(() => this.phone().length === 10);
  protected readonly countdown = computed(() => {
    const expiresAt = this.charge()?.expiresAt;
    if (!expiresAt) return null;
    const left = Math.max(0, Math.ceil((expiresAt - this.now()) / 1000));
    const h = Math.floor(left / 3600);
    const m = Math.floor((left % 3600) / 60);
    const s = left % 60;
    const mm = String(m).padStart(h ? 2 : 1, '0');
    return h ? `${h}:${mm}:${String(s).padStart(2, '0')}` : `${mm}:${String(s).padStart(2, '0')}`;
  });
  protected readonly canGenerate = computed(
    () => this.peyConnected() && this.amount() > 0 && this.phase() !== 'creating',
  );
  protected readonly canSend = computed(
    () =>
      this.peyConnected() &&
      this.amount() > 0 &&
      (this.phase() === 'edit' || this.phase() === 'waiting'),
  );
  protected readonly paidTime = computed(() => {
    const at = this.paidAt();
    return at
      ? new Date(at).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })
      : '';
  });

  private pollTimer: ReturnType<typeof setTimeout> | undefined;
  private clockTimer: ReturnType<typeof setInterval> | undefined;

  constructor() {
    if (this.user() && this.account() === null) void this.pey.get().catch(() => undefined);
    if (this.user()) {
      void this.charges
        .screenSettings()
        .then(({ autoTutorial }) => this.autoTutorial.set(autoTutorial))
        .catch(() => undefined);
    }
    effect(() => {
      const id = this.user() ? (this.business()?.id ?? null) : null;
      untracked(() => void this.loadPromos(id));
    });
    const query = inject(ActivatedRoute).snapshot.queryParamMap;
    const resume = query.get('cobro');
    const enviar = query.get('enviar');
    if (enviar === 'celular' || enviar === 'link') this.intent.set(enviar);
    if (resume && this.user()) void this.resume(resume);
    if (this.screen) {
      this.screen.onmessage = (event: MessageEvent<ScreenMessage>) => {
        const type = event.data?.type;
        if (type === 'hello') {
          this.markScreen(true);
          this.sendGuide();
        } else if (type === 'alive') {
          this.markScreen(true);
        } else if (type === 'bye') {
          this.markScreen(false);
        }
      };
      this.screen.postMessage({ type: 'ping' } satisfies ScreenMessage);
    }
    inject(DestroyRef).onDestroy(() => {
      this.stopWaiting();
      this.stopGuide();
      clearTimeout(this.screenTimer);
      this.screen?.close();
    });
  }

  protected press(key: string): void {
    let raw = this.raw();
    if (key === 'del') {
      raw = raw.slice(0, -1);
    } else if (key === '.') {
      if (raw.includes('.')) return;
      raw = (raw || '0') + '.';
    } else {
      const dot = raw.indexOf('.');
      if (dot >= 0 && raw.length - dot > 2) return;
      if (dot < 0 && raw.replace(/^0+/, '').length >= MAX_INT_DIGITS) return;
      raw = (raw === '0' ? '' : raw) + key;
    }
    this.edit(() => this.raw.set(raw));
  }

  private askPromo(method: ChargeMethod, phone?: string): void {
    const cents = Math.round(this.amount() * 100);
    const replaces = this.phase() === 'waiting';
    const applicable =
      replaces || this.codeOpen() ? [] : this.promos().filter((promo) => cents >= promo.minCents);
    if (!applicable.length) {
      this.promoId.set(null);
      void this.runAction(method, phone);
      return;
    }
    const preferred = applicable.find((promo) => promo.id === this.promoId());
    this.pending.set({ method, phone });
    this.promoChoice.set(preferred?.id ?? bestPromo(applicable, cents)?.id ?? null);
    this.promoOpen.set(true);
  }

  protected confirmPromo(): void {
    this.promoId.set(this.promoChoice());
    const pending = this.pending();
    this.promoOpen.set(false);
    this.pending.set(null);
    if (pending) void this.runAction(pending.method, pending.phone);
  }

  protected closePromo(): void {
    this.promoOpen.set(false);
    this.pending.set(null);
    this.promoChoice.set(null);
  }

  protected useLinkInstead(): void {
    this.error.set('');
    this.peyHelp.set(false);
    this.openSheet('whatsapp');
  }

  protected promoTotal(promo: CobrarPromotion): string {
    return this.pesos(
      Math.round(this.amount() * 100) - cobrarDiscount(promo, Math.round(this.amount() * 100)),
    );
  }

  protected totalWithoutPromo(): string {
    return this.pesos(Math.round(this.amount() * 100));
  }

  protected toggleCode(): void {
    this.promoId.set(null);
    this.codeOpen.update((open) => !open);
    if (!this.codeOpen()) this.code.set('');
  }

  protected promoLabel(promo: CobrarPromotion): string {
    return promo.kind === 'percent' ? `−${promo.percent}%` : `−$${promo.amountCents / 100}`;
  }

  protected pesos(cents: number): string {
    return (cents / 100).toLocaleString('es-MX', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }

  private async loadPromos(businessId: string | null): Promise<void> {
    this.promos.set([]);
    this.promoId.set(null);
    if (!businessId) return;
    try {
      const { promotions } = await this.promotionsApi.cobrar(businessId);
      if (this.business()?.id === businessId) this.promos.set(promotions);
    } catch {}
  }

  protected pickQuick(value: number): void {
    this.edit(() => this.raw.set(String(value)));
  }

  protected pickExpiry(expiry: Expiry): void {
    this.edit(() => this.expiry.set(expiry));
  }

  protected onConcept(event: Event): void {
    const value = (event.target as HTMLInputElement).value.slice(0, 40);
    this.edit(() => this.concept.set(value));
  }

  protected onRef(event: Event): void {
    const input = event.target as HTMLInputElement;
    const value = input.value.replace(/\D/g, '').slice(0, 7);
    input.value = value;
    this.edit(() => this.ref.set(value));
  }

  private edit(change: () => void): void {
    if (this.phase() === 'creating') return;
    change();
    if (this.phase() !== 'edit') this.reset(false);
    this.error.set('');
    this.peyHelp.set(false);
  }

  protected readonly intent = signal<'celular' | 'link' | null>(null);
  protected readonly primaryLabel = computed(() => {
    if (this.phase() === 'creating') return 'Generando…';
    const intent = this.intent();
    return intent === 'celular'
      ? 'Mandar a su celular'
      : intent === 'link'
        ? 'Crear link de pago'
        : 'Generar QR';
  });
  protected readonly canPrimary = computed(() =>
    this.intent() ? this.canSend() && this.phase() === 'edit' : this.canGenerate(),
  );

  protected runPrimary(): void {
    const intent = this.intent();
    if (intent === 'celular') this.openSheet('push');
    else if (intent === 'link') this.openSheet('whatsapp');
    else void this.generate();
  }

  protected generate(): void {
    this.askPromo('qr');
  }

  private async runAction(method: ChargeMethod, phone?: string): Promise<void> {
    if (method === 'qr') {
      const teach = this.autoTutorial() && this.canGenerate();
      if (teach) openCustomerScreen();
      if ((await this.createCharge('qr', undefined, teach)) && teach) {
        this.track('customer_screen');
        this.startGuide();
      }
      return;
    }
    if ((await this.createCharge(method, phone)) && method === 'push') this.closeSheet();
  }

  protected async regenerate(): Promise<void> {
    const old = this.charge();
    if (!old || this.phase() !== 'expired') return;
    this.phase.set('creating');
    this.error.set('');
    try {
      const charge = await this.charges.regenerate(old.id);
      this.charge.set(charge);
      this.phase.set('waiting');
      this.startWaiting();
      void this.router.navigate([], { queryParams: { cobro: charge.id }, replaceUrl: true });
    } catch (err) {
      this.phase.set('expired');
      this.error.set(messageFrom(err));
    }
  }

  private async resume(id: string): Promise<void> {
    try {
      const charge = await this.charges.get(id);
      this.raw.set(String(charge.amount));
      const typed =
        charge.concept !== charge.business?.name && charge.concept !== 'Cobro con Cobra';
      this.concept.set(typed ? charge.concept : '');
      this.ref.set(charge.numRef ?? '');
      this.expiry.set(
        this.expiries.find((e) => e.seconds === charge.expiration) ?? {
          label: duration(charge.expiration),
          seconds: charge.expiration,
        },
      );
      this.phone.set(charge.phone ?? '');
      this.charge.set(charge);
      if (charge.status === 'pending') {
        this.phase.set('waiting');
        this.startWaiting();
      } else if (charge.status === 'paid') {
        this.paidAt.set(charge.paidAt ?? charge.createdAt);
        this.phase.set('paid');
      } else {
        this.phase.set('expired');
      }
    } catch {
      this.error.set('No encontramos ese covro.');
    }
  }

  protected track(kind: ShareKind): void {
    const charge = this.charge();
    if (!charge) return;
    const phone = kind === 'whatsapp' && this.phoneValid() ? this.phone() : undefined;
    void this.charges.share(charge.id, kind, phone).catch(() => undefined);
  }

  private async createCharge(
    method: ChargeMethod,
    phone?: string,
    teach = false,
  ): Promise<boolean> {
    if (method === 'qr' ? !this.canGenerate() : !this.canSend()) return false;
    const replaces = this.phase() === 'waiting' ? this.charge()?.id : undefined;
    this.phase.set('creating');
    this.error.set('');
    this.sheetError.set('');
    this.peyHelp.set(false);
    const originalCents = Math.round(this.amount() * 100);
    const codeOpen = !replaces && this.codeOpen();
    const code = codeOpen ? this.code().trim() : '';
    const promo = replaces || codeOpen ? null : this.promo();
    try {
      const charge = await this.charges.create({
        ...(promo ? { promotionId: promo.id } : {}),
        ...(code ? { code } : {}),
        method,
        amount: Math.round(this.amount() * 100) / 100,
        concept: this.concept().trim(),
        expiration: this.expiry().seconds,
        numRef: this.ref() || undefined,
        phone,
        teach,
        replaces,
      });
      this.stopWaiting();
      this.charge.set(charge);
      if (promo || code) {
        this.applied.set({ name: promo?.name ?? `Código ${code.toUpperCase()}`, originalCents });
        this.raw.set(String(charge.amount));
        this.promoId.set(null);
        this.codeOpen.set(false);
        this.code.set('');
      }
      if (this.guide()?.chargeId !== charge.id) this.stopGuide();
      this.phase.set('waiting');
      this.startWaiting();
      if (this.router.url.includes('cobro=')) {
        void this.router.navigate([], { queryParams: { cobro: charge.id }, replaceUrl: true });
      }
      return true;
    } catch (err) {
      this.phase.set(replaces ? 'waiting' : 'edit');
      const message = messageFrom(err);
      this.peyHelp.set(peyFailure(err));
      if (this.sheet()) this.sheetError.set(message);
      else this.error.set(message);
      return false;
    }
  }

  private markScreen(active: boolean): void {
    clearTimeout(this.screenTimer);
    this.screenActive.set(active);
    if (active) this.screenTimer = setTimeout(() => this.screenActive.set(false), 5000);
  }

  private startGuide(): void {
    const charge = this.charge();
    if (!charge) return;
    this.guideState = null;
    this.guide.set({ chargeId: charge.id, run: ++this.guideRun });
    this.track('tutorial');
  }

  protected onGuideState(state: TutorialState): void {
    this.guideState = state;
    this.sendGuide();
  }

  protected stopGuide(): void {
    if (!this.guide()) return;
    this.guide.set(null);
    this.guideState = null;
    this.screen?.postMessage({ type: 'tutorial-off' } satisfies ScreenMessage);
  }

  private sendGuide(): void {
    const guide = this.guide();
    if (!guide || !this.guideState) return;
    this.screen?.postMessage({
      type: 'tutorial',
      chargeId: guide.chargeId,
      index: this.guideState.index,
      finished: this.guideState.finished,
    } satisfies ScreenMessage);
  }

  protected async toggleAutoTutorial(): Promise<void> {
    const next = !this.autoTutorial();
    this.autoTutorial.set(next);
    try {
      await this.charges.setAutoTutorial(next);
    } catch (err) {
      this.autoTutorial.set(!next);
      this.error.set(messageFrom(err));
    }
  }

  protected openSheet(sheet: Sheet): void {
    this.sheetError.set('');
    this.copied.set(false);
    this.sheet.set(sheet);
    if (sheet === 'mine') this.track('phone_qr');
  }

  protected closeSheet(): void {
    this.sheet.set(null);
  }

  protected onPhone(event: Event): void {
    const input = event.target as HTMLInputElement;
    let digits = input.value.replace(/\D/g, '');
    if (digits.length > 10 && digits.startsWith('52')) digits = digits.slice(2);
    digits = digits.slice(0, 10);
    input.value = digits;
    this.phone.set(digits);
    this.sheetError.set('');
  }

  protected sendPush(): void {
    if (!this.phoneValid()) return;
    this.askPromo('push', this.phone());
  }

  protected createLink(): void {
    if (this.phone() && !this.phoneValid()) return;
    this.askPromo('link', this.phone() || undefined);
  }

  protected openCustomerScreen(): void {
    openCustomerScreen();
    this.closeSheet();
    if (this.phase() === 'waiting') this.track('customer_screen');
  }

  protected teachNow(): void {
    if (this.phase() !== 'waiting') return;
    openCustomerScreen();
    this.closeSheet();
    this.startGuide();
  }

  protected async copy(text: string | null | undefined): Promise<void> {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    } catch {
      this.copied.set(false);
    }
  }

  protected goBack(): void {
    if (this.backTo) {
      void this.router.navigateByUrl(this.backTo);
      return;
    }
    if (window.history.length > 1) {
      window.history.back();
      return;
    }
    void this.router.navigateByUrl('/dashboard');
  }

  protected newCharge(): void {
    const charge = this.charge();
    if (charge && this.phase() === 'waiting')
      void this.charges.cancel(charge.id).catch(() => undefined);
    this.reset(true);
  }

  protected async share(): Promise<void> {
    const qrString = this.charge()?.qrString;
    if (!qrString) return;
    this.track('qr_image');
    const blob = await qrPng(qrMatrix(qrString));
    const file = new File([blob], `cobro-${this.amountText().replace(/,/g, '')}.png`, {
      type: 'image/png',
    });
    const text = `Págame $${this.amountText()} con CoDi${this.concept() ? ` · ${this.concept()}` : ''}`;
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], text }).catch(() => undefined);
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  protected toggleVoice(): void {
    this.voice.toggle();
  }

  protected onKeydown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [contenteditable]')) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (this.sheet()) {
      if (event.key === 'Escape') this.closeSheet();
      return;
    }
    if (/^[0-9]$/.test(event.key)) this.press(event.key);
    else if (event.key === '.' || event.key === ',') this.press('.');
    else if (event.key === 'Backspace') this.press('del');
    else if (event.key === 'Enter' && this.phase() === 'edit') {
      if (this.canPrimary()) this.runPrimary();
    } else return;
    event.preventDefault();
  }

  private reset(clearForm: boolean): void {
    this.stopWaiting();
    this.charge.set(null);
    this.paidAt.set(null);
    this.sheet.set(null);
    this.phone.set('');
    this.stopGuide();
    this.applied.set(null);
    this.phase.set('edit');
    if (this.router.url.includes('cobro=')) {
      void this.router.navigate([], { queryParams: {}, replaceUrl: true });
    }
    if (clearForm) {
      this.promoId.set(null);
      this.promoOpen.set(false);
      this.promoChoice.set(null);
      this.pending.set(null);
      this.raw.set('');
      this.concept.set('');
      this.ref.set('');
    }
  }

  private startWaiting(): void {
    this.stopWaiting();
    this.now.set(Date.now());
    this.clockTimer = setInterval(() => {
      this.now.set(Date.now());
      const expiresAt = this.charge()?.expiresAt;
      if (expiresAt && Date.now() >= expiresAt && this.phase() === 'waiting') {
        this.stopWaiting();
        this.phase.set('expired');
      }
    }, 1000);
    this.schedulePoll();
  }

  private schedulePoll(): void {
    this.pollTimer = setTimeout(() => void this.poll(), POLL_MS);
  }

  private async poll(): Promise<void> {
    const charge = this.charge();
    if (!charge || this.phase() !== 'waiting') return;
    try {
      const latest = await this.charges.get(charge.id);
      if (this.charge()?.id !== charge.id || this.phase() !== 'waiting') return;
      if (latest.status === 'paid') {
        this.stopWaiting();
        this.charge.set(latest);
        this.paidAt.set(latest.paidAt ?? Date.now());
        this.phase.set('paid');
        this.sheet.set(null);
        this.stopGuide();
        this.voice.announce(`Recibiste ${spoken(latest.amount)}.`);
        return;
      }
      if (latest.status === 'expired') {
        this.stopWaiting();
        this.stopGuide();
        this.phase.set('expired');
        return;
      }
    } catch (err) {
      if (err instanceof HttpErrorResponse && err.status === 422) {
        this.stopWaiting();
        this.error.set(messageFrom(err));
        return;
      }
    }
    if (this.phase() === 'waiting') this.schedulePoll();
  }

  private stopWaiting(): void {
    clearTimeout(this.pollTimer);
    clearInterval(this.clockTimer);
    this.pollTimer = this.clockTimer = undefined;
  }
}

function bestPromo(promos: CobrarPromotion[], cents: number): CobrarPromotion | null {
  return promos
    .filter((promo) => cents >= promo.minCents)
    .reduce<CobrarPromotion | null>((best, promo) => {
      if (!best) return promo;
      return cobrarDiscount(promo, cents) > cobrarDiscount(best, cents) ? promo : best;
    }, null);
}

function peyFailure(err: unknown): boolean {
  if (!(err instanceof HttpErrorResponse)) return false;
  if (err.status === 502 || err.status === 422) return true;
  const message = (err.error as { message?: unknown } | null)?.message;
  return err.status === 400 && typeof message === 'string' && message.startsWith('Pey ');
}

function messageFrom(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    const body = err.error as { message?: unknown } | null;
    if (typeof body?.message === 'string') return body.message;
    if (err.status === 0) return 'Sin conecsion. Rebisa tu internet e intenta de nuevo.';
  }
  return 'No pudimos jenerar el QR. Intenta de nuebo.';
}

function spoken(amount: number): string {
  const pesos = Math.floor(amount);
  const cents = Math.round((amount - pesos) * 100);
  const base = `${pesos.toLocaleString('es-MX')} ${pesos === 1 ? 'peso' : 'pesos'}`;
  return cents ? `${base} con ${cents} centavos` : base;
}

function duration(seconds: number): string {
  if (!seconds) return 'Sin límite';
  if (seconds % 3600 === 0) return `${seconds / 3600} h`;
  return `${Math.round(seconds / 60)} min`;
}
