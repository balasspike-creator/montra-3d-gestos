/**
 * Deteção de gestos da mão a partir dos 21 landmarks do MediaPipe HandLandmarker.
 * Módulo puro (sem dependências de DOM ou Three.js).
 */

export interface HandLandmark {
  x: number;
  y: number;
  z: number;
}

export type SwipeDirection = 'left' | 'right';

export interface GestureConfig {
  /** Distância normalizada entre o landmark 4 (polegar) e 8 (indicador) para ativar pinça. */
  pinchThreshold: number;
  /** Histerese para libertar pinça e evitar oscilações no limiar. */
  pinchReleaseThreshold: number;
  /** Cooldown mínimo entre dois gestos de deslize, em milissegundos. */
  swipeCooldownMs: number;
  /** Deslocamento horizontal mínimo (fração da largura do frame) para validar deslize. */
  swipeMinDistance: number;
  /** Velocidade horizontal mínima (larguras de frame por segundo). */
  swipeMinVelocity: number;
  /** Janela temporal máxima analisada para detetar um deslize rápido, em ms. */
  swipeWindowMs: number;
  /** Tempo mínimo entre amostras comparadas para evitar ruído pontual, em ms. */
  swipeMinDurationMs: number;
  /** Período de proteção após sair de uma pinça durante o qual o deslize é bloqueado. */
  postPinchGuardMs: number;
}

export const DEFAULT_GESTURE_CONFIG: GestureConfig = {
  pinchThreshold: 0.06,
  pinchReleaseThreshold: 0.082,
  swipeCooldownMs: 700,
  swipeMinDistance: 0.11,
  swipeMinVelocity: 0.65,
  swipeWindowMs: 340,
  swipeMinDurationMs: 50,
  postPinchGuardMs: 220,
};

/** Tolerância a frames em que a mão deixa de parecer aberta (desfoque de movimento). */
const SWIPE_OPEN_HAND_GRACE_MS = 160;
/** O deslize tem de ser mais horizontal que vertical por este fator. */
const SWIPE_HORIZONTAL_RATIO = 1.1;

export interface GestureSnapshot {
  handDetected: boolean;
  /** Distância euclidiana 2D normalizada entre o landmark 4 e o landmark 8. */
  pinchDistance: number | null;
  pinchThreshold: number;
  isPinching: boolean;
  isOpenHand: boolean;
  /** Deslocamento horizontal em coordenadas espelhadas (+ = direita no ecrã). */
  rotationDeltaX: number;
  /** Deslocamento vertical (+ = baixo no ecrã). */
  rotationDeltaY: number;
  /** Evento pontual disparado quando ocorre um deslize rápido com a mão aberta. */
  swipe: SwipeDirection | null;
  /** Tempo restante de cooldown do deslize em ms. */
  cooldownRemainingMs: number;
  /** Progresso de cooldown (0 = pronto, 1 = acabado de disparar). */
  cooldownRatio: number;
}

interface PalmSample {
  x: number;
  y: number;
  t: number;
}

const WRIST = 0;
const THUMB_TIP = 4;
const INDEX_PIP = 6;
const INDEX_TIP = 8;
const MIDDLE_MCP = 9;
const MIDDLE_PIP = 10;
const MIDDLE_TIP = 12;
const RING_PIP = 14;
const RING_TIP = 16;
const PINKY_PIP = 18;
const PINKY_TIP = 20;

const PALM_INDICES = [0, 5, 9, 13, 17] as const;

function distance2D(a: HandLandmark, b: HandLandmark): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function isFingerExtended(
  landmarks: readonly HandLandmark[],
  tipIdx: number,
  pipIdx: number,
  ratio = 1.09,
): boolean {
  const wrist = landmarks[WRIST];
  const tip = landmarks[tipIdx];
  const pip = landmarks[pipIdx];
  return distance2D(tip, wrist) > distance2D(pip, wrist) * ratio;
}

function isFingerCurled(
  landmarks: readonly HandLandmark[],
  tipIdx: number,
  pipIdx: number,
  ratio = 1.0,
): boolean {
  const wrist = landmarks[WRIST];
  return distance2D(landmarks[tipIdx], wrist) < distance2D(landmarks[pipIdx], wrist) * ratio;
}

/**
 * Deteta o gesto "dedo do meio": só o dedo médio estendido, indicador/anelar/mindinho dobrados.
 * O polegar é ignorado (as pessoas fazem o gesto com o polegar em várias posições).
 * Usa rácios relativos ao tamanho da palma, por isso funciona a qualquer distância da câmara.
 */
export function isMiddleFingerGesture(landmarks: readonly HandLandmark[] | null): boolean {
  if (!landmarks || landmarks.length < 21) return false;

  const wrist = landmarks[WRIST];
  const palmSize = distance2D(wrist, landmarks[MIDDLE_MCP]);
  if (palmSize < 1e-3) return false;

  const middleTipDist = distance2D(landmarks[MIDDLE_TIP], wrist);
  const middleExtended =
    isFingerExtended(landmarks, MIDDLE_TIP, MIDDLE_PIP, 1.18) && middleTipDist / palmSize > 1.55;
  if (!middleExtended) return false;

  const othersCurled =
    isFingerCurled(landmarks, INDEX_TIP, INDEX_PIP, 1.0) &&
    isFingerCurled(landmarks, RING_TIP, RING_PIP, 1.05) &&
    isFingerCurled(landmarks, PINKY_TIP, PINKY_PIP, 1.05);
  if (!othersCurled) return false;

  // O médio tem de se destacar claramente das outras pontas
  const maxOtherTip = Math.max(
    distance2D(landmarks[INDEX_TIP], wrist),
    distance2D(landmarks[RING_TIP], wrist),
    distance2D(landmarks[PINKY_TIP], wrist),
  );
  return middleTipDist > maxOtherTip * 1.4;
}

function computeMirroredPalmCenter(landmarks: readonly HandLandmark[]): { x: number; y: number } {
  let sumX = 0;
  let sumY = 0;
  for (const idx of PALM_INDICES) {
    sumX += 1 - landmarks[idx].x;
    sumY += landmarks[idx].y;
  }
  const count = PALM_INDICES.length;
  return { x: sumX / count, y: sumY / count };
}

export class GestureDetector {
  public readonly config: GestureConfig;

  private pinching = false;
  private lastPinchAnchor: { x: number; y: number } | null = null;
  private lastPinchActiveMs = -Infinity;
  private lastSwipeMs = -Infinity;
  private lastSwipeReadyMs = -Infinity;
  private palmHistory: PalmSample[] = [];

  constructor(config: Partial<GestureConfig> = {}) {
    this.config = { ...DEFAULT_GESTURE_CONFIG, ...config };
  }

  public reset(): void {
    this.pinching = false;
    this.lastPinchAnchor = null;
    this.palmHistory = [];
  }

  public getCooldownRemainingMs(nowMs: number): number {
    return Math.max(0, this.config.swipeCooldownMs - (nowMs - this.lastSwipeMs));
  }

  public update(landmarks: readonly HandLandmark[] | null, nowMs: number): GestureSnapshot {
    const cooldownRemainingMs = Math.max(0, this.config.swipeCooldownMs - (nowMs - this.lastSwipeMs));
    const cooldownRatio =
      this.config.swipeCooldownMs > 0 ? cooldownRemainingMs / this.config.swipeCooldownMs : 0;

    if (!landmarks || landmarks.length < 21) {
      this.pinching = false;
      this.lastPinchAnchor = null;
      this.palmHistory = [];
      return {
        handDetected: false,
        pinchDistance: null,
        pinchThreshold: this.config.pinchThreshold,
        isPinching: false,
        isOpenHand: false,
        rotationDeltaX: 0,
        rotationDeltaY: 0,
        swipe: null,
        cooldownRemainingMs,
        cooldownRatio,
      };
    }

    const thumbTip = landmarks[THUMB_TIP];
    const indexTip = landmarks[INDEX_TIP];
    const pinchDistance = distance2D(thumbTip, indexTip);

    // Histerese para evitar flicker quando a distância oscila perto do limiar
    const threshold = this.pinching
      ? this.config.pinchReleaseThreshold
      : this.config.pinchThreshold;
    const isPinching = pinchDistance < threshold;

    let rotationDeltaX = 0;
    let rotationDeltaY = 0;

    if (isPinching) {
      // Ponto médio espelhado entre polegar (4) e indicador (8)
      const anchor = {
        x: 1 - (thumbTip.x + indexTip.x) * 0.5,
        y: (thumbTip.y + indexTip.y) * 0.5,
      };

      if (this.pinching && this.lastPinchAnchor) {
        const dx = anchor.x - this.lastPinchAnchor.x;
        const dy = anchor.y - this.lastPinchAnchor.y;

        // Ignorar saltos impossíveis de perda súbita de tracking
        if (Math.abs(dx) < 0.25 && Math.abs(dy) < 0.25) {
          rotationDeltaX = dx;
          rotationDeltaY = dy;
        }
      }

      this.lastPinchAnchor = anchor;
      this.lastPinchActiveMs = nowMs;
      this.palmHistory = [];
    } else {
      this.lastPinchAnchor = null;
    }

    this.pinching = isPinching;

    // Verificação de mão aberta (dedos estendidos e sem pinça)
    const indexOpen = isFingerExtended(landmarks, INDEX_TIP, INDEX_PIP, 1.09);
    const middleOpen = isFingerExtended(landmarks, MIDDLE_TIP, MIDDLE_PIP, 1.09);
    const ringOpen = isFingerExtended(landmarks, RING_TIP, RING_PIP, 1.07);
    const pinkyOpen = isFingerExtended(landmarks, PINKY_TIP, PINKY_PIP, 1.05);
    const extendedCount =
      Number(indexOpen) + Number(middleOpen) + Number(ringOpen) + Number(pinkyOpen);

    const isOpenHand =
      !isPinching &&
      pinchDistance > this.config.pinchReleaseThreshold * 1.15 &&
      indexOpen &&
      middleOpen &&
      extendedCount >= 3;

    // Para deslizar basta uma mão "quase aberta" (≥ 2 dedos estendidos, sem pinça):
    // com movimento rápido o detetor costuma perder um ou dois dedos. Apontar só com
    // o indicador (cursor no ar) continua a não contar.
    const swipeReadyNow =
      !isPinching &&
      pinchDistance > this.config.pinchReleaseThreshold &&
      extendedCount >= 2;
    if (swipeReadyNow) {
      this.lastSwipeReadyMs = nowMs;
    }

    let swipe: SwipeDirection | null = null;
    const canSwipe =
      !isPinching &&
      nowMs - this.lastSwipeReadyMs <= SWIPE_OPEN_HAND_GRACE_MS &&
      cooldownRemainingMs <= 0 &&
      nowMs - this.lastPinchActiveMs > this.config.postPinchGuardMs;

    if (canSwipe) {
      const palm = computeMirroredPalmCenter(landmarks);
      this.palmHistory.push({ x: palm.x, y: palm.y, t: nowMs });

      const cutoff = nowMs - this.config.swipeWindowMs;
      while (this.palmHistory.length > 0 && this.palmHistory[0].t < cutoff) {
        this.palmHistory.shift();
      }

      if (this.palmHistory.length >= 2) {
        swipe = this.detectSwipe(palm, nowMs);
        if (swipe) {
          this.lastSwipeMs = nowMs;
          this.palmHistory = [];
        }
      }
    } else {
      // Limpar histórico fora das condições de deslize (inclui durante cooldown/pós-pinça)
      // para evitar que o movimento de retorno dispare imediatamente um segundo deslize
      this.palmHistory = [];
    }

    const updatedCooldownMs = Math.max(0, this.config.swipeCooldownMs - (nowMs - this.lastSwipeMs));
    const updatedCooldownRatio =
      this.config.swipeCooldownMs > 0 ? updatedCooldownMs / this.config.swipeCooldownMs : 0;

    return {
      handDetected: true,
      pinchDistance,
      pinchThreshold: this.config.pinchThreshold,
      isPinching,
      isOpenHand,
      rotationDeltaX,
      rotationDeltaY,
      swipe,
      cooldownRemainingMs: updatedCooldownMs,
      cooldownRatio: updatedCooldownRatio,
    };
  }

  private detectSwipe(current: { x: number; y: number }, nowMs: number): SwipeDirection | null {
    for (let i = 0; i < this.palmHistory.length - 1; i++) {
      const sample = this.palmHistory[i];
      const dtMs = nowMs - sample.t;
      if (dtMs < this.config.swipeMinDurationMs) {
        break;
      }

      const dx = current.x - sample.x;
      const dy = current.y - sample.y;
      const absDx = Math.abs(dx);
      const absDy = Math.abs(dy);
      const velocityX = absDx / (dtMs / 1000);

      if (
        absDx >= this.config.swipeMinDistance &&
        velocityX >= this.config.swipeMinVelocity &&
        absDx > absDy * SWIPE_HORIZONTAL_RATIO
      ) {
        return dx > 0 ? 'right' : 'left';
      }
    }

    return null;
  }
}
