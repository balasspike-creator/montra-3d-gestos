import { DEFAULT_GESTURE_CONFIG, GestureDetector, type SwipeDirection } from './gestures';
import { HandTracker, HandTrackerError, type CameraErrorInfo } from './hand-tracker';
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

const sceneContainer = getElement<HTMLDivElement>('scene-container');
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

const btnExplode = getElement<HTMLButtonElement>('btn-explode');
const btnChallenge = getElement<HTMLButtonElement>('btn-challenge');
const btnMute = getElement<HTMLButtonElement>('btn-mute');
const btnMuteText = getElement<HTMLSpanElement>('btn-mute-text');
const challengeHud = getElement<HTMLDivElement>('challenge-hud');
const challengeScoreEl = getElement<HTMLElement>('challenge-score');
const challengeComboEl = getElement<HTMLElement>('challenge-combo');
const challengeTimeEl = getElement<HTMLElement>('challenge-time');
const challengeFillEl = getElement<HTMLDivElement>('challenge-fill');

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

// Estado do Modo Desafio
let challengeActive = false;
let challengeScore = 0;
let challengeCombo = 1;
let challengeRemainingSec = 45;
let challengeLastMatchAt = 0;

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

function spawnNextChallengeTarget(): void {
  const rotX = (Math.random() - 0.5) * 1.8;
  const rotY = Math.random() * Math.PI * 2;
  showcase.setChallengeTarget(rotX, rotY);
}

function toggleChallengeMode(): void {
  challengeActive = !challengeActive;
  btnChallenge.classList.toggle('is-on', challengeActive);
  challengeHud.classList.toggle('hidden', !challengeActive);
  sound.playClick();

  if (challengeActive) {
    challengeScore = 0;
    challengeCombo = 1;
    challengeRemainingSec = 45;
    challengeScoreEl.textContent = '0';
    challengeComboEl.textContent = '×1';
    challengeTimeEl.textContent = '45s';
    spawnNextChallengeTarget();
    showToast('Modo Desafio: rode o objeto até alinhar com o anel verde!');
  } else {
    showcase.clearChallengeTarget();
  }
}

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

// Interação de apoio com rato / toque
sceneContainer.addEventListener('pointerdown', (event: PointerEvent) => {
  isDragging = true;
  lastPointerX = event.clientX;
  lastPointerY = event.clientY;
  showcase.setUserInteracting(true);
  sceneContainer.setPointerCapture(event.pointerId);
});

sceneContainer.addEventListener('pointermove', (event: PointerEvent) => {
  if (!isDragging) return;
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

function tick(nowMs: number): void {
  const dtSeconds = (nowMs - lastFrameTime) / 1000;
  lastFrameTime = nowMs;

  if (mode === 'active' && handTracker.isRunning) {
    try {
      const detected = handTracker.detect(nowMs);
      if (detected !== undefined) {
        const gesture = gestureDetector.update(detected, nowMs);

        // Desenhar pontos e esqueleto da mão sobre o vídeo espelhado
        handTracker.drawLandmarks(detected, {
          isPinching: gesture.isPinching,
          isOpenHand: gesture.isOpenHand,
          accentColor: showcase.currentMeta.accentHex,
        });

        // Aplicar rotação suave (o lerp acontece no Showcase3D)
        if (gesture.isPinching) {
          showcase.setUserInteracting(true);
          showcase.rotateActiveBy(gesture.rotationDeltaX, gesture.rotationDeltaY);
        } else if (!isDragging) {
          showcase.setUserInteracting(false);
        }

        // Aplicar alternância por deslize com cooldown de 1 segundo
        if (gesture.swipe) {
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

      // Atualizar barra de cooldown (1s) continuamente a cada frame
      if (gestureDetector.config.swipeCooldownMs > 0) {
        const remaining = gestureDetector.getCooldownRemainingMs(nowMs);
        cooldownWrap.classList.toggle('is-cooling', remaining > 0);
        cooldownFill.style.width = `${Math.round((remaining / gestureDetector.config.swipeCooldownMs) * 100)}%`;
      }
    } catch {
      deactivateCamera();
      showToast('Erro durante o rastreamento da mão. A câmara foi desativada.');
    }
  }

  if (challengeActive) {
    challengeRemainingSec = Math.max(0, challengeRemainingSec - dtSeconds);
    challengeTimeEl.textContent = `${Math.ceil(challengeRemainingSec)}s`;

    const progress = showcase.getAlignmentProgress();
    challengeFillEl.style.width = `${Math.round(progress * 100)}%`;

    if (progress >= 0.88 && nowMs - challengeLastMatchAt > 750) {
      challengeLastMatchAt = nowMs;
      challengeScore += 100 * challengeCombo;
      challengeCombo = Math.min(8, challengeCombo + 1);
      challengeScoreEl.textContent = String(challengeScore);
      challengeComboEl.textContent = `×${challengeCombo}`;
      sound.playMatchSuccess();
      spawnNextChallengeTarget();
    }

    if (challengeRemainingSec <= 0) {
      challengeActive = false;
      btnChallenge.classList.remove('is-on');
      challengeHud.classList.add('hidden');
      showcase.clearChallengeTarget();
      showToast(`Tempo esgotado! Pontuação final: ${challengeScore} pts`);
    }
  }

  showcase.update(dtSeconds);
  window.requestAnimationFrame(tick);
}

window.addEventListener('beforeunload', () => {
  handTracker.dispose();
  showcase.dispose();
});

window.requestAnimationFrame(tick);
