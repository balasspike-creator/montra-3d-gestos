import { AirPointer } from './air-pointer';
import { ArcadeGame, type ArcadeStats, type FeverLevel } from './arcade-game';
import {
  DEFAULT_GESTURE_CONFIG,
  GestureDetector,
  isMiddleFingerGesture,
  type HandLandmark,
  type SwipeDirection,
} from './gestures';
import { HandTracker, HandTrackerError, type CameraErrorInfo } from './hand-tracker';
import { OneEuroFilter2D } from './one-euro-filter';
import { SHOWCASE_ITEMS, Showcase3D, type ShowcaseItemMeta } from './showcase-3d';
import { SoundEngine } from './sound';
import './style.css';

type AppMode = 'idle' | 'starting' | 'active' | 'error' | 'manual';

function getElement<T extends Element>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Elemento DOM obrigatório não encontrado: #${id}`);
  }
  return el as unknown as T;
}

const appShell = getElement<HTMLDivElement>('app');
const hudTopEl = document.querySelector<HTMLElement>('.hud-top') ?? appShell;
const hudBottomEl = document.querySelector<HTMLElement>('.hud-bottom') ?? appShell;
const sceneContainer = getElement<HTMLDivElement>('scene-container');
const arcadeCanvas = getElement<HTMLCanvasElement>('arcade-canvas');
const cameraVideo = getElement<HTMLVideoElement>('camera-video');
const landmarkCanvas = getElement<HTMLCanvasElement>('landmark-canvas');

const previewCard = getElement<HTMLElement>('preview-card');
const previewPlaceholderText = getElement<HTMLSpanElement>('preview-placeholder-text');
const handBadge = getElement<HTMLSpanElement>('hand-badge');
const pinchValue = getElement<HTMLSpanElement>('pinch-value');
const pinchFill = getElement<HTMLDivElement>('pinch-fill');
const pinchTrack = pinchFill.parentElement;
const pinchThresholdMark = getElement<HTMLDivElement>('pinch-threshold-mark');
const swipeFlash = getElement<HTMLDivElement>('swipe-flash');

const objectIndexEl = getElement<HTMLSpanElement>('object-index');
const objectTitleEl = getElement<HTMLHeadingElement>('object-title');
const objectSubtitleEl = getElement<HTMLParagraphElement>('object-subtitle');
const objectPillButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>('#object-pills .object-pill'),
);

const gesturePill = getElement<HTMLDivElement>('gesture-pill');
const gestureLabel = getElement<HTMLSpanElement>('gesture-label');
const cooldownWrap = getElement<HTMLDivElement>('cooldown-wrap');
const cooldownFill = getElement<HTMLDivElement>('cooldown-fill');
const hintPinch = getElement<HTMLDivElement>('hint-pinch');
const hintSwipe = getElement<HTMLDivElement>('hint-swipe');

const btnArcade = getElement<HTMLButtonElement>('btn-arcade');
const arcadeHud = getElement<HTMLDivElement>('arcade-hud');
const arcadeScoreEl = getElement<HTMLElement>('arcade-score');
const arcadeComboPillEl = getElement<HTMLDivElement>('arcade-combo-pill');
const arcadeComboEl = getElement<HTMLElement>('arcade-combo');
const arcadeLivesEl = getElement<HTMLElement>('arcade-lives');
const arcadeTimeEl = getElement<HTMLElement>('arcade-time');
const arcadeBestEl = getElement<HTMLElement>('arcade-best');
const feverBannerEl = getElement<HTMLDivElement>('fever-banner');
const btnArcadeTopExit = getElement<HTMLButtonElement>('btn-arcade-top-exit');
const arcadeGameOverEl = getElement<HTMLDivElement>('arcade-gameover');
const gameoverScoreEl = getElement<HTMLElement>('gameover-score');
const gameoverSlicedEl = getElement<HTMLElement>('gameover-sliced');
const gameoverComboEl = getElement<HTMLElement>('gameover-combo');
const gameoverBestEl = getElement<HTMLElement>('gameover-best');
const btnArcadeRetry = getElement<HTMLButtonElement>('btn-arcade-retry');
const btnArcadeExit = getElement<HTMLButtonElement>('btn-arcade-exit');

const btnExplode = getElement<HTMLButtonElement>('btn-explode');
const btnChallenge = getElement<HTMLButtonElement>('btn-challenge');
const btnMute = getElement<HTMLButtonElement>('btn-mute');
const btnMuteText = getElement<HTMLSpanElement>('btn-mute-text');
const challengeHud = getElement<HTMLDivElement>('challenge-hud');
const challengeScoreEl = getElement<HTMLElement>('challenge-score');
const challengeComboEl = getElement<HTMLElement>('challenge-combo');
const challengeTimeEl = getElement<HTMLElement>('challenge-time');
const challengeFillEl = getElement<HTMLDivElement>('challenge-fill');
const challengeBestEl = getElement<HTMLElement>('challenge-best');
const challengeFeedbackEl = getElement<HTMLSpanElement>('challenge-feedback');

const btnToggleCamera = getElement<HTMLButtonElement>('btn-toggle-camera');
const btnToggleCameraText = getElement<HTMLSpanElement>('btn-toggle-camera-text');
const btnPrev = getElement<HTMLButtonElement>('btn-prev');
const btnNext = getElement<HTMLButtonElement>('btn-next');
const btnResetView = getElement<HTMLButtonElement>('btn-reset-view');

const startOverlay = getElement<HTMLDivElement>('start-overlay');
const overlayIconWrap = getElement<HTMLDivElement>('overlay-icon-wrap');
const iconHand = getElement<SVGElement>('icon-hand');
const iconWarning = getElement<SVGElement>('icon-warning');
const overlayKicker = getElement<HTMLParagraphElement>('overlay-kicker');
const overlayTitle = getElement<HTMLHeadingElement>('overlay-title');
const overlayDescription = getElement<HTMLParagraphElement>('overlay-description');
const overlaySteps = getElement<HTMLDivElement>('overlay-steps');
const errorBox = getElement<HTMLDivElement>('error-box');
const errorTitle = getElement<HTMLElement>('error-title');
const errorDetail = getElement<HTMLParagraphElement>('error-detail');
const errorTip = getElement<HTMLParagraphElement>('error-tip');
const btnStartCamera = getElement<HTMLButtonElement>('btn-start-camera');
const btnStartSpinner = getElement<HTMLSpanElement>('btn-start-spinner');
const btnStartLabel = getElement<HTMLSpanElement>('btn-start-label');
const btnContinueManual = getElement<HTMLButtonElement>('btn-continue-manual');

const toastEl = getElement<HTMLDivElement>('toast');
const toastMessageEl = getElement<HTMLSpanElement>('toast-message');
const toastCloseBtn = getElement<HTMLButtonElement>('toast-close');
const airCursorEl = getElement<HTMLDivElement>('air-cursor');
const airCursorProgressEl = getElement<SVGCircleElement>('air-cursor-progress');
const rudeTimeoutEl = getElement<HTMLDivElement>('rude-timeout');
const rudeCardEl = getElement<HTMLDivElement>('rude-card');
const rudeMessageEl = getElement<HTMLParagraphElement>('rude-message');
const rudeCountdownEl = getElement<HTMLSpanElement>('rude-countdown');
const rudeFillEl = getElement<HTMLDivElement>('rude-fill');

// Configurar marcador visual do limiar de pinça (escala 0..0.18)
const PINCH_GAUGE_MAX = 0.18;
const thresholdPct = Math.min(
  100,
  Math.max(0, (DEFAULT_GESTURE_CONFIG.pinchThreshold / PINCH_GAUGE_MAX) * 100),
);
pinchThresholdMark.style.left = `${thresholdPct.toFixed(1)}%`;

const showcase = new Showcase3D(sceneContainer);
const gestureDetector = new GestureDetector();
const sound = new SoundEngine();
const airPointer = new AirPointer(airCursorEl, airCursorProgressEl, {
  dwellDurationMs: 5000,
  clickCooldownMs: 650,
  hitTestIntervalMs: 32,
  onButtonClick: () => {
    sound.playClick();
  },
});
// One Euro Filter para mão firme parada e resposta instantânea em cortes rápidos
const bladeFilter = new OneEuroFilter2D(1.5, 3.2, 1.0);
let handBladeVisible = false;
let rawHandTipX = 0.5;
let rawHandTipY = 0.5;
let lastRenderedCombo = 1;
let lastRenderedScore = -1;
let lastRenderedLives = -1;
let lastRenderedTime = -1;
let lastRenderedBest = -1;
let comboPopTimer: number | null = null;

let lastRenderedFever: FeverLevel = 0;
let lastRenderedSlowMo = false;

function triggerFeverBanner(level: 1 | 2): void {
  feverBannerEl.classList.remove('is-show-1', 'is-show-2');
  feverBannerEl.textContent = level === 2 ? 'SOBRECARGA!' : 'FEBRE DOURADA!';
  void feverBannerEl.offsetWidth;
  feverBannerEl.classList.add(level === 2 ? 'is-show-2' : 'is-show-1');
}

function applyFeverUI(level: FeverLevel): void {
  if (level > lastRenderedFever && (level === 1 || level === 2)) {
    sound.playFever(level);
    triggerFeverBanner(level);
  }
  lastRenderedFever = level;
  appShell.dataset.fever = String(level);
  arcadeComboPillEl.classList.toggle('fever-1', level === 1);
  arcadeComboPillEl.classList.toggle('fever-2', level === 2);
  showcase.setFeverLevel(level);
}

const arcade = new ArcadeGame(showcase.getScene(), showcase.getCamera(), arcadeCanvas, {
  onSlice: (kind, _points, combo) => {
    if (kind === 'gold') {
      sound.playBonus();
    } else {
      sound.playSlice(combo);
    }
  },
  onBomb: () => {
    sound.playBomb();
  },
  onIceSlowMo: () => {
    sound.playIceSlowMo();
  },
  onHeartHeal: () => {
    sound.playHeartHeal();
  },
  onBossHit: (remainingHp) => {
    sound.playBossHit(remainingHp);
  },
  onBossBreak: () => {
    sound.playBossBreak();
  },
  onFeverChange: (level) => {
    applyFeverUI(level);
  },
  onGameOver: (stats) => {
    sound.playGameOver();
    applyFeverUI(0);
    appShell.dataset.slowmo = 'false';
    // Pequena pausa (500ms) para o movimento do último corte não clicar sozinho num botão
    airPointer.pauseFor(500, performance.now());
    gameoverScoreEl.textContent = String(stats.score);
    gameoverSlicedEl.textContent = String(stats.slicedCount);
    gameoverComboEl.textContent = `×${stats.maxCombo}`;
    gameoverBestEl.textContent = String(stats.bestScore);
    arcadeGameOverEl.classList.remove('is-hidden');
  },
});
const handTracker = new HandTracker(cameraVideo, landmarkCanvas, {
  onStreamEnded: () => {
    if (mode === 'active') {
      deactivateCamera();
      showToast('A ligação à câmara foi interrompida.');
    }
  },
});

let mode: AppMode = 'idle';
let lastFrameTime = performance.now();
let lastSwipeFeedbackUntil = 0;
let lastSwipeFeedbackDir: SwipeDirection | null = null;
let lastStatusKey = '';
let toastTimer: number | null = null;
let isDragging = false;
let lastPointerX = 0;
let lastPointerY = 0;
let activeTouchPinchDist: number | null = null;
let screenWakeLock: WakeLockSentinel | null = null;

async function requestWakeLock(): Promise<void> {
  try {
    if (!('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
    if (screenWakeLock && !screenWakeLock.released) return;
    screenWakeLock = await navigator.wakeLock.request('screen');
    screenWakeLock.addEventListener('release', () => {
      screenWakeLock = null;
    });
  } catch {
    // Ignorar se o browser ou o modo de poupança de bateria recusar Wake Lock
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    void requestWakeLock();
  }
});

window.addEventListener(
  'pointerdown',
  () => {
    void requestWakeLock();
  },
  { passive: true },
);

// Estado do Modo Desafio: rodar o objeto até o marcador luminoso entrar na mira e mantê-lo lá
const CHALLENGE_DURATION_SEC = 45;
const CHALLENGE_LOCK_ANGLE_RAD = 0.2; // ~11°: tolerância para "trancar" na mira
const CHALLENGE_LOCK_MS = 600; // tempo a manter dentro da mira
const CHALLENGE_FAST_SEC = 6; // acertar mais depressa que isto dá bónus e mantém o combo
const CHALLENGE_TIME_BONUS_SEC = 2; // cada acerto devolve tempo
const CHALLENGE_BEST_STORAGE_KEY = 'montra3d_challenge_best_v1';
let challengeActive = false;
let challengeScore = 0;
let challengeCombo = 1;
let challengeHits = 0;
let challengeRemainingSec = CHALLENGE_DURATION_SEC;
let challengeLockMs = 0;
let challengeTargetStartMs = 0;
let challengeBest = 0;
try {
  challengeBest = Math.max(
    0,
    Number.parseInt(window.localStorage.getItem(CHALLENGE_BEST_STORAGE_KEY) ?? '0', 10) || 0,
  );
} catch {
  // localStorage bloqueado: recorde só nesta sessão
}

// Timeout por má educação (gesto do dedo do meio)
const RUDE_HOLD_MS = 450; // tempo a manter o gesto para disparar (evita falsos positivos)
const RUDE_GAP_TOLERANCE_MS = 200; // tolera frames isolados em que o gesto não é reconhecido
const RUDE_BASE_TIMEOUT_MS = 10_000;
const RUDE_REPEAT_EXTRA_MS = 5_000;
const RUDE_MAX_TIMEOUT_MS = 30_000;
const RUDE_MESSAGES = [
  'A montra ficou ofendida e precisa de um momento para se recompor.',
  'Outra vez?! Reincidência detetada. O castigo foi prolongado.',
  'Isto já é pessoal. A montra vai fingir que não o conhece durante uns tempos.',
];
let rudeHoldStartMs: number | null = null;
let rudeLastSeenMs = -Infinity;
let rudeOffenses = 0;
let rudeTimeoutStartMs = 0;
let rudeTimeoutUntilMs = 0;
let rudeLastCountdown = -1;

function isRudeTimeoutActive(nowMs: number): boolean {
  return nowMs < rudeTimeoutUntilMs;
}

function startRudeTimeout(nowMs: number): void {
  rudeOffenses += 1;
  const duration = Math.min(
    RUDE_MAX_TIMEOUT_MS,
    RUDE_BASE_TIMEOUT_MS + (rudeOffenses - 1) * RUDE_REPEAT_EXTRA_MS,
  );
  rudeTimeoutStartMs = nowMs;
  rudeTimeoutUntilMs = nowMs + duration;
  rudeLastCountdown = -1;
  rudeMessageEl.textContent = RUDE_MESSAGES[Math.min(rudeOffenses, RUDE_MESSAGES.length) - 1];

  // Congelar interação: esconder cursor no ar, largar lâmina e rotação
  airPointer.hide();
  handBladeVisible = false;
  bladeFilter.reset();
  if (arcade.isActive) arcade.clearBlade();
  isDragging = false;
  showcase.setUserInteracting(false);

  rudeCardEl.classList.remove('is-shaking');
  void rudeCardEl.offsetWidth; // reiniciar animação se reincidir durante o timeout
  rudeCardEl.classList.add('is-shaking');
  rudeTimeoutEl.classList.remove('is-hidden');
  sound.playRudeBuzzer();
}

function endRudeTimeout(nowMs: number): void {
  rudeTimeoutUntilMs = 0;
  rudeHoldStartMs = null;
  rudeTimeoutEl.classList.add('is-hidden');
  rudeCardEl.classList.remove('is-shaking');
  // Evitar cliques acidentais do cursor no ar logo a seguir
  airPointer.pauseFor(600, nowMs);
  showToast('Desculpas aceites. Os controlos estão de volta.');
}

/** Vigia o gesto em cada frame do detetor; dispara (ou prolonga) o timeout quando mantido. */
function watchForRudeness(landmarks: readonly HandLandmark[] | null, nowMs: number): void {
  if (isMiddleFingerGesture(landmarks)) {
    if (rudeHoldStartMs === null || nowMs - rudeLastSeenMs > RUDE_GAP_TOLERANCE_MS) {
      rudeHoldStartMs = nowMs;
    }
    rudeLastSeenMs = nowMs;
    if (nowMs - rudeHoldStartMs >= RUDE_HOLD_MS) {
      startRudeTimeout(nowMs);
      rudeHoldStartMs = null; // exige novo gesto mantido para voltar a disparar
    }
  } else if (nowMs - rudeLastSeenMs > RUDE_GAP_TOLERANCE_MS) {
    rudeHoldStartMs = null;
  }
}

function updateRudeTimeoutUI(nowMs: number): void {
  const remainingMs = Math.max(0, rudeTimeoutUntilMs - nowMs);
  const total = Math.max(1, rudeTimeoutUntilMs - rudeTimeoutStartMs);
  rudeFillEl.style.width = `${((remainingMs / total) * 100).toFixed(1)}%`;
  const secs = Math.ceil(remainingMs / 1000);
  if (secs !== rudeLastCountdown) {
    rudeLastCountdown = secs;
    rudeCountdownEl.textContent = String(secs);
  }
}

function showToast(message: string): void {
  toastMessageEl.textContent = message;
  toastEl.classList.remove('hidden');
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
  }
  toastTimer = window.setTimeout(() => {
    toastEl.classList.add('hidden');
    toastTimer = null;
  }, 4500);
}

function setGesturePill(state: string, text: string): void {
  const key = `${state}|${text}`;
  if (key === lastStatusKey) return;
  lastStatusKey = key;
  gesturePill.dataset.state = state;
  gestureLabel.textContent = text;
}

function updateActiveObjectUI(meta: ShowcaseItemMeta): void {
  document.documentElement.style.setProperty('--accent', meta.accentHex);
  objectIndexEl.textContent = `${meta.code} · 0${SHOWCASE_ITEMS.length}`;
  objectTitleEl.textContent = meta.title;
  objectSubtitleEl.textContent = meta.subtitle;

  for (const btn of objectPillButtons) {
    const idx = Number(btn.dataset.index);
    const active = idx === meta.index;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  }
}

function triggerSwipeFlash(direction: SwipeDirection): void {
  swipeFlash.classList.remove('flash-left', 'flash-right');
  // Forçar reflow para reiniciar a animação CSS caso ocorra novo deslize
  void swipeFlash.offsetWidth;
  swipeFlash.classList.add(direction === 'right' ? 'flash-right' : 'flash-left');

  hintSwipe.classList.add('is-swiped');
  window.setTimeout(() => {
    hintSwipe.classList.remove('is-swiped');
  }, 480);
}

function setOverlayToStart(): void {
  overlayIconWrap.classList.remove('is-error');
  iconHand.classList.remove('hidden');
  iconWarning.classList.add('hidden');
  overlayKicker.classList.remove('is-error');
  overlayKicker.textContent = 'CONTROLADO POR GESTOS';
  overlayTitle.textContent = 'Explore a montra com as mãos';
  overlayDescription.textContent =
    'Ative a câmara para rodar os 3 objetos 3D através de pinça (polegar e indicador) e alternar entre peças com um deslize rápido da mão aberta. Todo o processamento decorre localmente no browser.';
  overlaySteps.classList.remove('hidden');
  errorBox.classList.add('hidden');
  btnStartLabel.textContent = 'Ativar câmara';
  btnContinueManual.textContent = 'Continuar com rato';
  startOverlay.classList.remove('is-hidden');
}

function setOverlayToError(info: CameraErrorInfo): void {
  overlayIconWrap.classList.add('is-error');
  iconHand.classList.add('hidden');
  iconWarning.classList.remove('hidden');
  overlayKicker.classList.add('is-error');
  overlayKicker.textContent = 'ERRO DE ACESSO À CÂMARA';
  overlayTitle.textContent = info.title;
  overlayDescription.textContent =
    'Pode tentar conceder a permissão novamente ou continuar a explorar a montra 3D utilizando o rato e as setas do teclado.';
  overlaySteps.classList.add('hidden');
  errorTitle.textContent = info.title;
  errorDetail.textContent = info.message;
  errorTip.textContent = info.tip;
  errorBox.classList.remove('hidden');
  btnStartLabel.textContent = 'Tentar novamente';
  btnContinueManual.textContent = 'Continuar sem câmara';
  startOverlay.classList.remove('is-hidden');
}

function setStartingUI(starting: boolean): void {
  btnStartCamera.disabled = starting;
  btnToggleCamera.disabled = starting;
  btnStartSpinner.classList.toggle('hidden', !starting);
  if (starting) {
    btnStartLabel.textContent = 'A iniciar câmara...';
    btnToggleCameraText.textContent = 'A ligar...';
    setGesturePill('ready', 'A iniciar deteção...');
    previewPlaceholderText.textContent = 'A ligar câmara...';
  }
}

function updateControlsForMode(nextMode: AppMode): void {
  mode = nextMode;
  const active = nextMode === 'active';

  previewCard.dataset.active = String(active);
  if (!active) {
    previewCard.classList.remove('is-pinching');
    handBadge.textContent = nextMode === 'error' ? 'ERRO' : 'OFF';
    pinchValue.textContent = '—';
    pinchFill.style.width = '0%';
    hintPinch.classList.remove('is-highlighted');
    cooldownWrap.classList.remove('is-cooling');
  }

  btnToggleCameraText.textContent = active ? 'Desativar câmara' : 'Ativar câmara';
  btnToggleCamera.setAttribute('aria-label', active ? 'Desativar câmara' : 'Ativar câmara');
}

async function activateCamera(): Promise<void> {
  if (mode === 'starting') return;

  updateControlsForMode('starting');
  setStartingUI(true);
  gestureDetector.reset();

  try {
    await handTracker.start();
    void requestWakeLock();
    updateControlsForMode('active');
    startOverlay.classList.add('is-hidden');
    setGesturePill('ready', 'Mostre a mão à câmara');
    handBadge.textContent = 'LIVE';
  } catch (error) {
    handTracker.stop();
    const info: CameraErrorInfo =
      error instanceof HandTrackerError
        ? error.info
        : {
          code: 'unknown',
          title: 'Erro inesperado',
          message: 'Não foi possível inicializar a câmara ou o detetor de mãos.',
          tip: 'Recarregue a página e tente novamente.',
        };

    updateControlsForMode('error');
    previewPlaceholderText.textContent = info.title;
    setGesturePill('error', info.title);
    setOverlayToError(info);
  } finally {
    setStartingUI(false);
    if (mode === 'active') {
      btnToggleCameraText.textContent = 'Desativar câmara';
    } else if (mode === 'error') {
      btnStartLabel.textContent = 'Tentar novamente';
      btnToggleCameraText.textContent = 'Tentar câmara';
    } else {
      btnToggleCameraText.textContent = 'Ativar câmara';
    }
  }
}

function deactivateCamera(): void {
  handTracker.stop();
  gestureDetector.reset();
  airPointer.hide();
  handBladeVisible = false;
  showcase.setUserInteracting(false);
  updateControlsForMode('manual');
  previewPlaceholderText.textContent = 'Câmara em pausa';
  setGesturePill('idle', 'Modo manual (rato)');
}

function selectObject(index: number, exitSign?: 1 | -1): void {
  const meta = showcase.selectIndex(index, exitSign);
  updateActiveObjectUI(meta);
  sound.playSwitch(meta.index);
}

function spawnNextChallengeTarget(nowMs: number): void {
  showcase.spawnChallengeTarget();
  challengeLockMs = 0;
  challengeTargetStartMs = nowMs;
}

let challengeFeedbackTimer: number | null = null;
function showChallengeFeedback(text: string): void {
  challengeFeedbackEl.textContent = text;
  challengeFeedbackEl.classList.remove('is-show');
  void challengeFeedbackEl.offsetWidth; // reiniciar animação
  challengeFeedbackEl.classList.add('is-show');
  if (challengeFeedbackTimer !== null) window.clearTimeout(challengeFeedbackTimer);
  challengeFeedbackTimer = window.setTimeout(() => {
    challengeFeedbackEl.classList.remove('is-show');
    challengeFeedbackTimer = null;
  }, 1100);
}

function setChallengeUIVisible(active: boolean): void {
  btnChallenge.classList.toggle('is-on', active);
  challengeHud.classList.toggle('hidden', !active);
  challengeHud.classList.remove('is-locking');
  syncUiLayout();
}

// Escala da interface: o desenho de referência é 1440×860; abaixo disso os painéis
// encolhem (os objetos 3D mantêm sempre o tamanho). Nunca abaixo de 62% para continuar legível.
const UI_REFERENCE_W = 1440;
const UI_REFERENCE_H = 860;
const UI_MIN_SCALE = 0.62;

/**
 * - calcula a escala da interface (--ui-scale) a partir do tamanho da janela;
 * - mede as barras já escaladas e publica --hud-top-h / --hud-bottom-h (px reais no ecrã)
 *   para o painel do Desafio, os avisos e a pré-visualização da câmara se posicionarem.
 */
function syncUiLayout(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  // Em ecrãs estreitos (< 960px) o layout já se reorganiza em coluna: aí só a altura conta,
  // para não deixar botões minúsculos no telemóvel.
  const byWidth = w >= 960 ? w / UI_REFERENCE_W : 1;
  const scale = Math.min(1, Math.max(UI_MIN_SCALE, Math.min(byWidth, h / UI_REFERENCE_H)));
  appShell.style.setProperty('--ui-scale', scale.toFixed(3));
  // Janelas pequenas: painéis mais compactos (ex.: esconder a dica fixa do Desafio)
  appShell.classList.toggle('ui-compact', scale < 0.8);

  // getBoundingClientRect já inclui a escala (transform)
  const topH = hudTopEl.getBoundingClientRect().bottom;
  const bottomH = Math.max(0, h - hudBottomEl.getBoundingClientRect().top);
  appShell.style.setProperty('--hud-top-h', `${Math.round(topH)}px`);
  appShell.style.setProperty('--hud-bottom-h', `${Math.round(bottomH)}px`);
}

function toggleChallengeMode(): void {
  challengeActive = !challengeActive;
  setChallengeUIVisible(challengeActive);
  sound.playClick();

  if (challengeActive) {
    challengeScore = 0;
    challengeCombo = 1;
    challengeHits = 0;
    challengeRemainingSec = CHALLENGE_DURATION_SEC;
    challengeScoreEl.textContent = '0';
    challengeComboEl.textContent = '×1';
    challengeTimeEl.textContent = `${CHALLENGE_DURATION_SEC}s`;
    challengeBestEl.textContent = String(challengeBest);
    challengeFillEl.style.width = '0%';
    spawnNextChallengeTarget(performance.now());
    showToast('Modo Desafio: rode o objeto até o ponto luminoso entrar na mira verde e mantenha-o lá!');
  } else {
    showcase.clearChallengeTarget();
  }
}

function finishChallenge(): void {
  challengeActive = false;
  setChallengeUIVisible(false);
  showcase.clearChallengeTarget();
  sound.playGameOver();

  const isRecord = challengeScore > challengeBest;
  if (isRecord) {
    challengeBest = challengeScore;
    try {
      window.localStorage.setItem(CHALLENGE_BEST_STORAGE_KEY, String(challengeBest));
    } catch {
      // Ignorar
    }
  }
  const alvos = challengeHits === 1 ? 'alvo' : 'alvos';
  showToast(
    isRecord && challengeScore > 0
      ? `Novo recorde! ${challengeScore} pts · ${challengeHits} ${alvos}`
      : `Tempo esgotado! ${challengeScore} pts · ${challengeHits} ${alvos} · Recorde: ${challengeBest}`,
  );
}

/** Lógica por frame do Modo Desafio. */
function updateChallenge(dtSeconds: number, nowMs: number): void {
  const dt = Math.min(dtSeconds, 0.1);
  challengeRemainingSec = Math.max(0, challengeRemainingSec - dt);
  challengeTimeEl.textContent = `${Math.ceil(challengeRemainingSec)}s`;
  challengeFillEl.style.width = `${Math.round(showcase.getAlignmentProgress() * 100)}%`;

  // "Trancar" na mira: tem de ficar dentro da tolerância durante CHALLENGE_LOCK_MS
  const aligned = showcase.getAlignmentAngle() < CHALLENGE_LOCK_ANGLE_RAD;
  challengeLockMs = aligned
    ? challengeLockMs + dt * 1000
    : Math.max(0, challengeLockMs - dt * 2000);
  showcase.setChallengeLockProgress(challengeLockMs / CHALLENGE_LOCK_MS);
  challengeHud.classList.toggle('is-locking', aligned);

  if (challengeLockMs >= CHALLENGE_LOCK_MS) {
    const secs = (nowMs - challengeTargetStartMs) / 1000;
    const fast = secs <= CHALLENGE_FAST_SEC;
    const speedBonus = Math.round(Math.max(0, CHALLENGE_FAST_SEC - secs) * 25);
    const points = (100 + speedBonus) * challengeCombo;
    challengeScore += points;
    challengeHits += 1;
    challengeCombo = fast ? Math.min(8, challengeCombo + 1) : 1;
    challengeRemainingSec += CHALLENGE_TIME_BONUS_SEC;

    challengeScoreEl.textContent = String(challengeScore);
    challengeComboEl.textContent = `×${challengeCombo}`;
    showChallengeFeedback(
      `+${points}${fast ? ' · rápido!' : ''} · +${CHALLENGE_TIME_BONUS_SEC}s`,
    );
    sound.playMatchSuccess();
    showcase.pulseChallengeSuccess();
    spawnNextChallengeTarget(nowMs);
  }

  if (challengeRemainingSec <= 0) {
    finishChallenge();
  }
}

function syncArcadeHud(stats: ArcadeStats): void {
  if (stats.score !== lastRenderedScore) {
    lastRenderedScore = stats.score;
    arcadeScoreEl.textContent = String(stats.score);
  }
  if (stats.combo !== lastRenderedCombo) {
    const grew = stats.combo > lastRenderedCombo;
    lastRenderedCombo = stats.combo;
    arcadeComboEl.textContent = `×${stats.combo}`;
    if (grew && stats.combo > 1) {
      arcadeComboPillEl.classList.add('is-pop');
      if (comboPopTimer !== null) window.clearTimeout(comboPopTimer);
      comboPopTimer = window.setTimeout(() => {
        arcadeComboPillEl.classList.remove('is-pop');
        comboPopTimer = null;
      }, 150);
    }
  }
  if (stats.lives !== lastRenderedLives) {
    lastRenderedLives = stats.lives;
    arcadeLivesEl.textContent = '♥'.repeat(Math.max(0, stats.lives)) || '—';
  }
  const ceilTime = Math.ceil(stats.timeRemainingSec);
  if (ceilTime !== lastRenderedTime) {
    lastRenderedTime = ceilTime;
    arcadeTimeEl.textContent = `${ceilTime}s`;
    arcadeTimeEl.classList.toggle('is-low', ceilTime <= 10 && ceilTime > 0);
  }
  if (stats.bestScore !== lastRenderedBest) {
    lastRenderedBest = stats.bestScore;
    arcadeBestEl.textContent = String(stats.bestScore);
  }
  if (stats.slowMoActive !== lastRenderedSlowMo) {
    lastRenderedSlowMo = stats.slowMoActive;
    appShell.dataset.slowmo = String(stats.slowMoActive);
  }
}

function enterArcadeMode(): void {
  if (challengeActive) {
    toggleChallengeMode();
  }
  handBladeVisible = false;
  bladeFilter.reset();
  lastRenderedScore = -1;
  lastRenderedCombo = 1;
  lastRenderedLives = -1;
  lastRenderedTime = -1;
  lastRenderedBest = -1;
  lastRenderedSlowMo = false;
  lastRenderedFever = 0;
  appShell.dataset.slowmo = 'false';
  feverBannerEl.classList.remove('is-show-1', 'is-show-2');
  arcadeComboEl.textContent = '×1';
  appShell.classList.add('is-arcade');
  applyFeverUI(0);
  showcase.setShowcaseVisible(false);
  arcade.start();
  void requestWakeLock();
  btnArcade.classList.add('is-on');
  arcadeHud.classList.remove('hidden');
  arcadeGameOverEl.classList.add('is-hidden');
  syncArcadeHud(arcade.getStats());
  sound.playClick();
  showToast(
    mode === 'active'
      ? 'Mova o indicador no ar para cortar alvos e evitar bombas!'
      : 'Arraste rápido com o dedo ou rato para fatiar!',
  );
}

function exitArcadeMode(): void {
  arcade.stop();
  handBladeVisible = false;
  bladeFilter.reset();
  appShell.classList.remove('is-arcade');
  appShell.dataset.slowmo = 'false';
  feverBannerEl.classList.remove('is-show-1', 'is-show-2');
  lastRenderedFever = 0;
  applyFeverUI(0);
  showcase.setShowcaseVisible(true);
  btnArcade.classList.remove('is-on');
  arcadeHud.classList.add('hidden');
  arcadeGameOverEl.classList.add('is-hidden');
  sound.playClick();
}

btnArcade.addEventListener('click', () => {
  if (arcade.isActive) {
    exitArcadeMode();
  } else {
    enterArcadeMode();
  }
});

btnArcadeRetry.addEventListener('click', () => {
  enterArcadeMode();
});

btnArcadeExit.addEventListener('click', () => {
  exitArcadeMode();
});

btnArcadeTopExit.addEventListener('click', () => {
  exitArcadeMode();
});

btnExplode.addEventListener('click', () => {
  const exploded = showcase.toggleExploded();
  btnExplode.classList.toggle('is-on', exploded);
  sound.playExplode(exploded);
});

btnChallenge.addEventListener('click', () => {
  toggleChallengeMode();
});

btnMute.addEventListener('click', () => {
  const muted = sound.toggleMute();
  btnMuteText.textContent = muted ? 'Som: OFF' : 'Som: ON';
});

// Eventos dos botões
btnStartCamera.addEventListener('click', () => {
  void activateCamera();
});

btnToggleCamera.addEventListener('click', () => {
  if (mode === 'active') {
    deactivateCamera();
  } else {
    void activateCamera();
  }
});

btnContinueManual.addEventListener('click', () => {
  startOverlay.classList.add('is-hidden');
  updateControlsForMode('manual');
  previewPlaceholderText.textContent = 'Sem sinal de vídeo';
  setGesturePill('idle', 'Modo manual (rato)');
  showToast('Arraste o objeto com o rato ou use as setas ← / → para navegar.');
});

btnPrev.addEventListener('click', () => {
  const meta = showcase.switchBySwipe('right');
  updateActiveObjectUI(meta);
  sound.playSwitch(meta.index);
});

btnNext.addEventListener('click', () => {
  const meta = showcase.switchBySwipe('left');
  updateActiveObjectUI(meta);
  sound.playSwitch(meta.index);
});

btnResetView.addEventListener('click', () => {
  showcase.resetActiveRotation();
});

for (const pill of objectPillButtons) {
  pill.addEventListener('click', () => {
    const idx = Number(pill.dataset.index);
    if (Number.isInteger(idx)) {
      selectObject(idx);
    }
  });
}

toastCloseBtn.addEventListener('click', () => {
  toastEl.classList.add('hidden');
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
    toastTimer = null;
  }
});

// Interação de apoio com rato / toque (com getCoalescedEvents para máxima reatividade)
sceneContainer.addEventListener('pointerdown', (event: PointerEvent) => {
  isDragging = true;
  lastPointerX = event.clientX;
  lastPointerY = event.clientY;
  showcase.setUserInteracting(true);
  sceneContainer.setPointerCapture(event.pointerId);
  if (arcade.isActive) {
    const invW = 1 / Math.max(1, window.innerWidth);
    const invH = 1 / Math.max(1, window.innerHeight);
    arcade.pushBladeSample(event.clientX * invW, event.clientY * invH, performance.now());
  }
});

sceneContainer.addEventListener('pointermove', (event: PointerEvent) => {
  if (!isDragging) return;
  if (arcade.isActive) {
    const invW = 1 / Math.max(1, window.innerWidth);
    const invH = 1 / Math.max(1, window.innerHeight);
    const now = performance.now();
    // Captar todos os pontos intermédios que o ecrã tátil registou entre frames
    const events =
      typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : [event];
    if (events.length > 0) {
      for (let i = 0; i < events.length; i++) {
        const e = events[i];
        arcade.pushBladeSample(e.clientX * invW, e.clientY * invH, now);
      }
    } else {
      arcade.pushBladeSample(event.clientX * invW, event.clientY * invH, now);
    }
    return;
  }
  const dx = (event.clientX - lastPointerX) / Math.max(240, window.innerWidth * 0.55);
  const dy = (event.clientY - lastPointerY) / Math.max(240, window.innerHeight * 0.55);
  lastPointerX = event.clientX;
  lastPointerY = event.clientY;
  showcase.rotateActiveBy(dx, dy);
});

function stopPointerDrag(event: PointerEvent): void {
  if (!isDragging) return;
  isDragging = false;
  showcase.setUserInteracting(false);
  if (arcade.isActive && !handBladeVisible) {
    arcade.clearBlade();
  }
  if (sceneContainer.hasPointerCapture(event.pointerId)) {
    sceneContainer.releasePointerCapture(event.pointerId);
  }
}

sceneContainer.addEventListener('pointerup', stopPointerDrag);
sceneContainer.addEventListener('pointercancel', stopPointerDrag);

// Zoom com roda do rato
sceneContainer.addEventListener(
  'wheel',
  (event: WheelEvent) => {
    event.preventDefault();
    showcase.zoomBy(event.deltaY * 0.003);
  },
  { passive: false },
);

// Zoom com 2 dedos no telemóvel
sceneContainer.addEventListener('touchmove', (event: TouchEvent) => {
  if (event.touches.length === 2) {
    const dx = event.touches[0].clientX - event.touches[1].clientX;
    const dy = event.touches[0].clientY - event.touches[1].clientY;
    const dist = Math.hypot(dx, dy);
    if (activeTouchPinchDist !== null) {
      showcase.zoomBy((activeTouchPinchDist - dist) * 0.015);
    }
    activeTouchPinchDist = dist;
  } else {
    activeTouchPinchDist = null;
  }
});

sceneContainer.addEventListener('touchend', () => {
  activeTouchPinchDist = null;
});

// Atalhos de teclado
window.addEventListener('keydown', (event: KeyboardEvent) => {
  if (isRudeTimeoutActive(performance.now())) return;
  if (event.key === 'ArrowRight') {
    const meta = showcase.switchBySwipe('left');
    updateActiveObjectUI(meta);
  } else if (event.key === 'ArrowLeft') {
    const meta = showcase.switchBySwipe('right');
    updateActiveObjectUI(meta);
  } else if (event.key === '1' || event.key === '2' || event.key === '3') {
    selectObject(Number(event.key) - 1);
  } else if (event.key.toLowerCase() === 'r') {
    showcase.resetActiveRotation();
  } else if (event.key.toLowerCase() === 'e') {
    const exploded = showcase.toggleExploded();
    btnExplode.classList.toggle('is-on', exploded);
    sound.playExplode(exploded);
  }
});

// Se o utilizador revogar a permissão da câmara enquanto o vídeo está ativo
cameraVideo.addEventListener('ended', () => {
  if (mode === 'active') {
    deactivateCamera();
    showToast('A ligação à câmara foi interrompida.');
  }
});

// Inicializar UI
updateActiveObjectUI(SHOWCASE_ITEMS[0]);
setOverlayToStart();
updateControlsForMode('idle');

// Reajustar escala e posições sempre que a janela ou a interface mudam de tamanho
const uiLayoutObserver = new ResizeObserver(() => syncUiLayout());
uiLayoutObserver.observe(hudTopEl);
uiLayoutObserver.observe(hudBottomEl);
uiLayoutObserver.observe(challengeHud);
uiLayoutObserver.observe(appShell);
syncUiLayout();

function tick(nowMs: number): void {
  const dtSeconds = (nowMs - lastFrameTime) / 1000;
  lastFrameTime = nowMs;

  if (mode === 'active' && handTracker.isRunning) {
    try {
      const detected = handTracker.detect(nowMs);
      if (detected !== undefined) {
        watchForRudeness(detected, nowMs);
      }
      if (detected !== undefined && isRudeTimeoutActive(nowMs)) {
        // Em castigo: só desenhar a mão (a vermelho) e ignorar todos os gestos
        handTracker.drawLandmarks(detected, {
          isPinching: false,
          isOpenHand: false,
          accentColor: '#f87171',
          minimalMode: arcade.isActive,
        });
      } else if (detected !== undefined) {
        if (arcade.isActive) {
          const arcadeStats = arcade.getStats();
          const pinchNow =
            detected && detected.length >= 21
              ? Math.hypot(detected[4].x - detected[8].x, detected[4].y - detected[8].y) <
              DEFAULT_GESTURE_CONFIG.pinchThreshold
              : false;
          airPointer.setHandLandmarks(detected, pinchNow, nowMs);

          // No Modo Jogo: poupar CPU evitando atualizar barras técnicas da Montra
          handTracker.drawLandmarks(detected, {
            isPinching: pinchNow,
            isOpenHand: false,
            accentColor:
              appShell.dataset.fever === '2'
                ? '#ff3b9a'
                : appShell.dataset.fever === '1'
                  ? '#fbbf24'
                  : '#22d3ee',
            minimalMode: true,
          });

          if (!arcadeStats.gameOver && detected && detected.length >= 9) {
            rawHandTipX = 1 - detected[8].x;
            rawHandTipY = detected[8].y;
            handBladeVisible = true;
          } else {
            handBladeVisible = false;
            bladeFilter.reset();
            if (!isDragging) {
              arcade.clearBlade();
            }
          }
        } else {
          const gesture = gestureDetector.update(detected, nowMs);
          // Quando a mão está aberta para deslizar/trocar de objeto na Montra, esconder o cursor
          let airResult = { clickedButton: false };
          if (gesture.isOpenHand) {
            airPointer.hide();
          } else {
            airResult = airPointer.setHandLandmarks(detected, gesture.isPinching, nowMs);
          }

          // Desenhar pontos e esqueleto da mão sobre o vídeo espelhado
          handTracker.drawLandmarks(detected, {
            isPinching: gesture.isPinching,
            isOpenHand: gesture.isOpenHand,
            accentColor: showcase.currentMeta.accentHex,
          });

          // Se estiver a apontar/clicar num botão, não rodar o objeto 3D atrás
          if (!airResult.clickedButton && !airPointer.isHoveringButton) {
            // Aplicar rotação suave (o lerp acontece no Showcase3D)
            if (gesture.isPinching) {
              showcase.setUserInteracting(true);
              showcase.rotateActiveBy(gesture.rotationDeltaX, gesture.rotationDeltaY);
            } else if (!isDragging) {
              showcase.setUserInteracting(false);
            }
          }

          // Alternância por deslize (com cooldown). Um deslize é intencional: aplica-se mesmo
          // que a mão passe por cima de um botão, exceto se esse frame já resultou num clique.
          if (gesture.swipe && !airResult.clickedButton) {
            const meta = showcase.switchBySwipe(gesture.swipe);
            updateActiveObjectUI(meta);
            sound.playSwitch(meta.index);
            triggerSwipeFlash(gesture.swipe);
            lastSwipeFeedbackDir = gesture.swipe;
            lastSwipeFeedbackUntil = nowMs + 650;
          }

          // Atualizar indicadores da pré-visualização
          previewCard.classList.toggle('is-pinching', gesture.isPinching);
          hintPinch.classList.toggle('is-highlighted', gesture.isPinching);

          if (gesture.handDetected && gesture.pinchDistance !== null) {
            const pct = Math.min(100, Math.max(0, (gesture.pinchDistance / PINCH_GAUGE_MAX) * 100));
            pinchFill.style.width = `${pct.toFixed(1)}%`;
            pinchTrack?.setAttribute('aria-valuenow', String(Math.round(pct)));
            pinchValue.textContent = `${gesture.pinchDistance.toFixed(3)} / ${gesture.pinchThreshold.toFixed(2)}`;
            handBadge.textContent = gesture.isPinching ? 'PINÇA' : gesture.isOpenHand ? 'ABERTA' : 'MÃO';
          } else {
            pinchFill.style.width = '0%';
            pinchTrack?.setAttribute('aria-valuenow', '0');
            pinchValue.textContent = '—';
            handBadge.textContent = 'LIVE';
          }

          // Atualizar texto do estado
          const cooling = gesture.cooldownRemainingMs > 0;
          if (nowMs < lastSwipeFeedbackUntil && lastSwipeFeedbackDir) {
            const label =
              lastSwipeFeedbackDir === 'right'
                ? 'Deslize → peça anterior'
                : 'Deslize ← próxima peça';
            setGesturePill('swipe', label);
          } else if (!gesture.handDetected) {
            setGesturePill('ready', 'Mostre a mão à câmara');
          } else if (gesture.isPinching) {
            setGesturePill('pinch', 'Pinça ativa — a rodar');
          } else if (gesture.isOpenHand && cooling) {
            setGesturePill('open', 'Mão aberta — em cooldown');
          } else if (gesture.isOpenHand) {
            setGesturePill('open', 'Mão aberta — deslize para trocar');
          } else {
            setGesturePill('ready', 'Mão detetada');
          }
        }
      }

      // Atualizar barra de cooldown do deslize apenas fora do Modo Jogo
      if (!arcade.isActive && gestureDetector.config.swipeCooldownMs > 0) {
        const remaining = gestureDetector.getCooldownRemainingMs(nowMs);
        cooldownWrap.classList.toggle('is-cooling', remaining > 0);
        cooldownFill.style.width = `${Math.round((remaining / gestureDetector.config.swipeCooldownMs) * 100)}%`;
      }
    } catch {
      deactivateCamera();
      showToast('Erro durante o rastreamento da mão. A câmara foi desativada.');
    }
  }

  // Timeout por má educação: congela jogo, desafio e cursor até a contagem terminar
  const rudeActive = isRudeTimeoutActive(nowMs);
  if (rudeActive) {
    updateRudeTimeoutUI(nowMs);
  } else if (rudeTimeoutUntilMs !== 0) {
    endRudeTimeout(nowMs);
  }

  // Atualizar cursor no ar a 60+ FPS (no Modo Jogo só aparece sobre botões como "Sair" ou no ecrã final)
  if (mode === 'active' && !rudeActive) {
    const suppressAirCursor = arcade.isActive && !arcade.getStats().gameOver;
    airPointer.update(nowMs, suppressAirCursor);
  }

  // One Euro Filter a 60+ FPS desacoplado do MediaPipe (~28 FPS)
  if (arcade.isActive && !arcade.getStats().gameOver && handBladeVisible && !isDragging) {
    const smooth = bladeFilter.filter(rawHandTipX, rawHandTipY, nowMs);
    arcade.pushBladeSample(smooth.x, smooth.y, nowMs);
  }

  if (challengeActive && !rudeActive) {
    updateChallenge(dtSeconds, nowMs);
  }

  if (arcade.isActive && !rudeActive) {
    arcade.update(dtSeconds, nowMs);
    syncArcadeHud(arcade.getStats());
  }

  showcase.update(dtSeconds);
  window.requestAnimationFrame(tick);
}

window.addEventListener('beforeunload', () => {
  if (screenWakeLock) {
    void screenWakeLock.release().catch(() => {});
    screenWakeLock = null;
  }
  airPointer.dispose();
  arcade.dispose();
  handTracker.dispose();
  showcase.dispose();
});

window.requestAnimationFrame(tick);
