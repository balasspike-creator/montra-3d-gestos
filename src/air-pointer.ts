import type { HandLandmark } from './gestures';
import { OneEuroFilter2D } from './one-euro-filter';

export interface AirPointerOptions {
  /** Tempo de permanência (ms) sobre um botão para clicar automaticamente. */
  dwellDurationMs?: number;
  /** Cooldown (ms) após um clique para evitar cliques acidentais seguidos. */
  clickCooldownMs?: number;
  /** Intervalo mínimo (ms) entre chamadas a elementFromPoint para poupar CPU. */
  hitTestIntervalMs?: number;
  /** Callback executado sempre que um botão é clicado no ar. */
  onButtonClick?: (button: HTMLButtonElement, method: 'dwell' | 'pinch') => void;
}

const WRIST = 0;
const THUMB_TIP = 4;
const INDEX_PIP = 6;
const INDEX_TIP = 8;
const MIDDLE_MCP = 9;
const RING_CIRCUMFERENCE = 2 * Math.PI * 16; // r = 16
const PRE_PINCH_CLOSE_DIST = 0.12;
const PRE_PINCH_HOLD_DIST = 0.095;
const PINCH_CLICK_DIST_ON_BUTTON = 0.072;
const PINCH_LOCK_RELEASE_DIST = 0.125;
const PALM_ESCAPE_DIST = 0.065;
const HAND_LOST_GRACE_MS = 140;

function dist2D(a: HandLandmark, b: HandLandmark): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Rato no ar otimizado baseado na ponta do indicador (landmark 8).
 * - Move com One Euro Filter a 60+ FPS usando transform: translate3d (GPU).
 * - Suporta clique instantâneo por pinça (4↔8) ou clique automático por permanência (dwell).
 * - Throttle em elementFromPoint para zero lag no telemóvel.
 */
export class AirPointer {
  private readonly cursorEl: HTMLElement;
  private readonly progressCircle: SVGCircleElement;
  private readonly filter = new OneEuroFilter2D(1.2, 2.5, 1.0);

  private readonly dwellDurationMs: number;
  private readonly clickCooldownMs: number;
  private readonly hitTestIntervalMs: number;
  private readonly onButtonClick?: (button: HTMLButtonElement, method: 'dwell' | 'pinch') => void;

  private rawX = 0.5;
  private rawY = 0.5;
  private smoothX = 0.5;
  private smoothY = 0.5;
  private visible = false;
  private lastScreenX = -999;
  private lastScreenY = -999;
  private lastHandSeenMs = -Infinity;

  // Bloqueio anti-salto (pre-pinch anchor lock): evita que o cursor suba/desça
  // ao dobrar o indicador para juntar com o polegar durante um clique em pinça
  private prevPinchDist: number | null = null;
  private pinchLocked = false;
  private lockPalmX = 0.5;
  private lockPalmY = 0.5;
  private lockCursorX = 0.5;
  private lockCursorY = 0.5;

  private lastHitTestMs = -Infinity;
  private hoveredButton: HTMLButtonElement | null = null;
  private hoverStartMs = 0;
  private lastClickMs = -Infinity;
  private lastClickedButton: HTMLButtonElement | null = null;
  private pausedUntilMs = -Infinity;
  private wasPinching = false;
  private clickPulseTimer: number | null = null;
  private lastRenderedProgress = -1;

  constructor(
    cursorEl: HTMLElement,
    progressCircle: SVGCircleElement,
    options: AirPointerOptions = {},
  ) {
    this.cursorEl = cursorEl;
    this.progressCircle = progressCircle;
    this.dwellDurationMs = options.dwellDurationMs ?? 600;
    this.clickCooldownMs = options.clickCooldownMs ?? 650;
    this.hitTestIntervalMs = options.hitTestIntervalMs ?? 32;
    this.onButtonClick = options.onButtonClick;

    this.progressCircle.style.strokeDasharray = `${RING_CIRCUMFERENCE}`;
    this.progressCircle.style.strokeDashoffset = `${RING_CIRCUMFERENCE}`;
  }

  /**
   * Pausa temporariamente os cliques automáticos (ex.: ao abrir o ecrã de Fim da Ronda)
   * para evitar cliques acidentais causados pelo movimento anterior.
   */
  public pauseFor(durationMs: number, nowMs = performance.now()): void {
    this.pausedUntilMs = Math.max(this.pausedUntilMs, nowMs + durationMs);
    this.lastClickedButton = null;
    this.hoverStartMs = this.pausedUntilMs;
    this.setProgress(0);
  }

  public get isHoveringButton(): boolean {
    return this.visible && this.hoveredButton !== null;
  }

  public get currentScreenPosition(): { x: number; y: number } {
    return {
      x: this.smoothX * window.innerWidth,
      y: this.smoothY * window.innerHeight,
    };
  }

  /**
   * Atualiza o alvo bruto vindo do MediaPipe (~28 FPS).
   */
  public setHandLandmarks(
    landmarks: readonly HandLandmark[] | null,
    isPinching: boolean,
    nowMs: number,
  ): { clickedButton: boolean } {
    if (!landmarks || landmarks.length < 10) {
      // Tolerância breve (140ms) se o MediaPipe falhar 1–2 frames
      if (this.visible && nowMs - this.lastHandSeenMs < HAND_LOST_GRACE_MS) {
        return { clickedButton: false };
      }
      this.hide();
      this.wasPinching = false;
      this.prevPinchDist = null;
      this.releasePinchLock();
      return { clickedButton: false };
    }

    this.lastHandSeenMs = nowMs;

    // Mantém o cursor ativo mesmo quando o dedo aponta direto para a lente da câmara
    const indexTipDist = dist2D(landmarks[INDEX_TIP], landmarks[WRIST]);
    const indexPipDist = dist2D(landmarks[INDEX_PIP], landmarks[WRIST]);
    const notTightFist = indexTipDist > 0.055 || indexTipDist > indexPipDist * 0.92;

    if (!notTightFist && !isPinching) {
      this.hide();
      this.wasPinching = false;
      this.prevPinchDist = null;
      this.releasePinchLock();
      return { clickedButton: false };
    }

    const tipX = 1 - landmarks[INDEX_TIP].x;
    const tipY = landmarks[INDEX_TIP].y;
    const palmX = 1 - landmarks[MIDDLE_MCP].x;
    const palmY = landmarks[MIDDLE_MCP].y;
    const pinchDist = dist2D(landmarks[THUMB_TIP], landmarks[INDEX_TIP]);
    const isClosingPinch =
      this.prevPinchDist !== null &&
      pinchDist < PRE_PINCH_CLOSE_DIST &&
      pinchDist < this.prevPinchDist - 0.0025;
    this.prevPinchDist = pinchDist;

    // Ativar bloqueio anti-salto assim que o polegar e o indicador começam a aproximar-se sobre um botão
    if (
      !this.pinchLocked &&
      this.hoveredButton &&
      (isClosingPinch || pinchDist < PRE_PINCH_HOLD_DIST || isPinching)
    ) {
      this.pinchLocked = true;
      this.lockPalmX = palmX;
      this.lockPalmY = palmY;
      this.lockCursorX = this.smoothX;
      this.lockCursorY = this.smoothY;
    }

    // Libertar bloqueio se o utilizador abrir a mão ou afastar significativamente a palma
    if (this.pinchLocked) {
      const palmMoved = Math.hypot(palmX - this.lockPalmX, palmY - this.lockPalmY);
      if ((!isPinching && pinchDist > PINCH_LOCK_RELEASE_DIST) || palmMoved > PALM_ESCAPE_DIST) {
        this.releasePinchLock();
      }
    }

    if (this.pinchLocked) {
      // Mantém o cursor parado no ponto exato antes do movimento de pinça!
      this.rawX = this.lockCursorX;
      this.rawY = this.lockCursorY;
    } else {
      this.rawX = tipX;
      this.rawY = tipY;
    }

    if (!this.visible) {
      this.filter.reset();
      this.smoothX = this.rawX;
      this.smoothY = this.rawY;
      this.visible = true;
    }

    // Clique imediato em pinça suave quando bloqueado sobre um botão
    const effectivePinch =
      isPinching || (this.hoveredButton !== null && pinchDist < PINCH_CLICK_DIST_ON_BUTTON);
    let clickedButton = false;
    const pinchJustStarted = effectivePinch && !this.wasPinching;
    this.wasPinching = effectivePinch;

    if (
      pinchJustStarted &&
      this.hoveredButton &&
      !this.hoveredButton.disabled &&
      nowMs >= this.pausedUntilMs &&
      nowMs - this.lastClickMs >= this.clickCooldownMs
    ) {
      this.fireClick(this.hoveredButton, 'pinch', nowMs);
      clickedButton = true;
    }

    return { clickedButton };
  }

  private releasePinchLock(): void {
    this.pinchLocked = false;
  }

  /**
   * Corre em cada frame de render (60+ FPS) com One Euro Filter e transform GPU.
   * Quando `suppressed` é verdadeiro (ex.: durante o corte ativo no Modo Jogo),
   * apenas deteta botões se estiver sobre um botão visível (como "Sair").
   */
  public update(nowMs: number, suppressed = false): void {
    if (!this.visible) {
      this.cursorEl.classList.remove('is-visible', 'is-hovering');
      return;
    }

    if (this.pinchLocked) {
      this.smoothX = this.lockCursorX;
      this.smoothY = this.lockCursorY;
    } else {
      const filtered = this.filter.filter(this.rawX, this.rawY, nowMs);
      this.smoothX = Math.max(0, Math.min(1, filtered.x));
      this.smoothY = Math.max(0, Math.min(1, filtered.y));
    }

    const screenX = this.smoothX * window.innerWidth;
    const screenY = this.smoothY * window.innerHeight;

    // Hit-test com throttle para manter FPS elevados no telemóvel
    const movedEnough =
      Math.abs(screenX - this.lastScreenX) > 3.5 || Math.abs(screenY - this.lastScreenY) > 3.5;
    if (nowMs - this.lastHitTestMs >= this.hitTestIntervalMs || movedEnough) {
      this.lastHitTestMs = nowMs;
      this.lastScreenX = screenX;
      this.lastScreenY = screenY;
      this.performHitTest(screenX, screenY, nowMs);
    }

    // No Modo Jogo ativo, mostrar cursor apenas quando o dedo paira sobre um botão (ex.: "Sair")
    const shouldShow = !suppressed || this.hoveredButton !== null;
    this.cursorEl.classList.toggle('is-visible', shouldShow);
    this.cursorEl.classList.toggle('is-hovering', this.hoveredButton !== null);

    if (shouldShow) {
      this.cursorEl.style.transform = `translate3d(${screenX.toFixed(1)}px, ${screenY.toFixed(1)}px, 0)`;
    }

    // Atualizar anel de progresso de clique por permanência (dwell)
    if (
      this.hoveredButton &&
      !this.hoveredButton.disabled &&
      nowMs >= this.pausedUntilMs &&
      nowMs - this.lastClickMs >= this.clickCooldownMs
    ) {
      const sameBlocked =
        this.hoveredButton === this.lastClickedButton &&
        nowMs - this.lastClickMs < 1300;
      if (!sameBlocked) {
        const startRef = Math.max(this.hoverStartMs, this.pausedUntilMs);
        const elapsed = nowMs - startRef;
        const progress = Math.max(0, Math.min(1, elapsed / this.dwellDurationMs));
        this.setProgress(progress);

        if (progress >= 1) {
          this.fireClick(this.hoveredButton, 'dwell', nowMs);
        }
      } else {
        this.setProgress(0);
      }
    } else {
      this.setProgress(0);
    }
  }

  public hide(): void {
    this.visible = false;
    this.pinchLocked = false;
    this.prevPinchDist = null;
    this.filter.reset();
    this.clearHover();
    this.setProgress(0);
    this.cursorEl.classList.remove('is-visible', 'is-hovering');
  }

  private performHitTest(screenX: number, screenY: number, nowMs: number): void {
    let validBtn = this.findButtonAt(screenX, screenY);

    // Pequena tolerância magnética (+12px) para facilitar acertar em botões no ar no telemóvel
    if (!validBtn) {
      const offsets: ReadonlyArray<readonly [number, number]> = [
        [12, 0],
        [-12, 0],
        [0, 12],
        [0, -12],
      ];
      for (const [ox, oy] of offsets) {
        validBtn = this.findButtonAt(screenX + ox, screenY + oy);
        if (validBtn) break;
      }
    }

    if (validBtn !== this.hoveredButton) {
      this.clearHover();
      this.hoveredButton = validBtn;
      this.hoverStartMs = Math.max(nowMs, this.pausedUntilMs);

      if (validBtn) {
        validBtn.classList.add('air-hover');
      } else {
        this.lastClickedButton = null;
      }
    }
  }

  private findButtonAt(x: number, y: number): HTMLButtonElement | null {
    const el = document.elementFromPoint(x, y);
    const btn = el ? (el.closest('button') as HTMLButtonElement | null) : null;
    return btn && !btn.disabled ? btn : null;
  }

  private clearHover(): void {
    if (this.hoveredButton) {
      this.hoveredButton.classList.remove('air-hover');
      this.hoveredButton = null;
    }
  }

  private fireClick(button: HTMLButtonElement, method: 'dwell' | 'pinch', nowMs: number): void {
    this.lastClickMs = nowMs;
    this.lastClickedButton = button;
    this.hoverStartMs = nowMs;
    this.setProgress(0);

    this.cursorEl.classList.add('is-clicking');
    if (this.clickPulseTimer !== null) window.clearTimeout(this.clickPulseTimer);
    this.clickPulseTimer = window.setTimeout(() => {
      this.cursorEl.classList.remove('is-clicking');
      this.clickPulseTimer = null;
    }, 190);

    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(18);
      }
    } catch {
      // Ignorar
    }

    this.onButtonClick?.(button, method);
    this.releasePinchLock();
    button.click();
  }

  private setProgress(progress: number): void {
    const quantized = Math.round(progress * 100);
    if (quantized === this.lastRenderedProgress) return;
    this.lastRenderedProgress = quantized;
    const offset = RING_CIRCUMFERENCE * (1 - progress);
    this.progressCircle.style.strokeDashoffset = `${offset.toFixed(2)}`;
  }

  public dispose(): void {
    this.hide();
    if (this.clickPulseTimer !== null) {
      window.clearTimeout(this.clickPulseTimer);
      this.clickPulseTimer = null;
    }
  }
}
