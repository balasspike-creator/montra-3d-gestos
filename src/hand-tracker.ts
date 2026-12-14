import {
  FilesetResolver,
  HandLandmarker,
  type NormalizedLandmark,
} from '@mediapipe/tasks-vision';
import type { HandLandmark } from './gestures';

export type CameraErrorCode =
  | 'permission-denied'
  | 'not-found'
  | 'not-readable'
  | 'overconstrained'
  | 'insecure-context'
  | 'unsupported'
  | 'model-load-failed'
  | 'unknown';

export interface CameraErrorInfo {
  code: CameraErrorCode;
  title: string;
  message: string;
  tip: string;
}

export class HandTrackerError extends Error {
  public readonly info: CameraErrorInfo;

  constructor(info: CameraErrorInfo, cause?: unknown) {
    super(info.message, cause ? { cause } : undefined);
    this.name = 'HandTrackerError';
    this.info = info;
  }
}

export interface DrawHandOptions {
  isPinching: boolean;
  isOpenHand: boolean;
  accentColor: string;
  /** Modo compacto circular para o Modo Jogo (mostra apenas o ponto do indicador). */
  minimalMode?: boolean;
}

const HAND_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  // Polegar
  [0, 1], [1, 2], [2, 3], [3, 4],
  // Indicador
  [0, 5], [5, 6], [6, 7], [7, 8],
  // Médio
  [0, 9], [9, 10], [10, 11], [11, 12],
  // Anelar
  [0, 13], [13, 14], [14, 15], [15, 16],
  // Mindinho
  [0, 17], [17, 18], [18, 19], [19, 20],
  // Palma
  [5, 9], [9, 13], [13, 17],
];

const FINGERTIP_INDICES = new Set([4, 8, 12, 16, 20]);

const DEFAULT_WASM_CDN =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/wasm';
const DEFAULT_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

function formatRawError(error: unknown): string {
  if (error instanceof Error) {
    return `${error.name}: ${error.message}`;
  }
  return String(error);
}

function classifyCameraError(error: unknown): CameraErrorInfo {
  const domError = error as { name?: string; message?: string } | null;
  const name = domError?.name ?? '';

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return {
      code: 'permission-denied',
      title: 'Permissão da câmara recusada',
      message:
        'O acesso à câmara foi bloqueado. Sem esta permissão não é possível detetar gestos da mão.',
      tip: 'Clique no ícone de definições/cadeado na barra de endereço do browser, permita o acesso à câmara e prima «Tentar novamente».',
    };
  }

  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      code: 'not-found',
      title: 'Nenhuma câmara encontrada',
      message: 'Não foi detetada nenhuma webcam ligada ou disponível neste dispositivo.',
      tip: 'Ligue uma câmara externa ou confirme nas definições do sistema se a câmara está ativa.',
    };
  }

  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return {
      code: 'not-readable',
      title: 'Câmara ocupada ou indisponível',
      message: 'A câmara já está a ser utilizada por outra aplicação ou separador.',
      tip: 'Feche programas como Zoom, Teams ou outros separadores com vídeo e tente novamente.',
    };
  }

  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
    return {
      code: 'overconstrained',
      title: 'Resolução não suportada',
      message: 'A sua câmara não suporta as definições de vídeo solicitadas.',
      tip: 'Tente novamente ou verifique se a webcam está a funcionar corretamente.',
    };
  }

  if (name === 'SecurityError') {
    return {
      code: 'insecure-context',
      title: 'Contexto não seguro',
      message: 'O browser exige HTTPS ou localhost para aceder à câmara.',
      tip: 'Abra a aplicação através de http://localhost ou de uma ligação HTTPS segura.',
    };
  }

  return {
    code: 'unknown',
    title: 'Não foi possível ativar a câmara',
    message:
      domError?.message || 'Ocorreu um erro inesperado ao iniciar o vídeo da câmara.',
    tip: 'Confirme as permissões do browser e a disponibilidade da webcam antes de tentar novamente.',
  };
}

export class HandTracker {
  private readonly video: HTMLVideoElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly wasmBasePath: string;
  private readonly modelAssetPath: string;

  private landmarker: HandLandmarker | null = null;
  private stream: MediaStream | null = null;
  private lastVideoTime = -1;
  private lastDetectMs = -Infinity;
  private running = false;
  private readonly onStreamEnded?: () => void;
  /** Intervalo mínimo entre inferências MediaPipe (~31 FPS) para fluidez e baixa carga no telemóvel. */
  private static readonly MIN_DETECT_INTERVAL_MS = 32;

  constructor(
    video: HTMLVideoElement,
    canvas: HTMLCanvasElement,
    options?: { wasmBasePath?: string; modelAssetPath?: string; onStreamEnded?: () => void },
  ) {
    this.video = video;
    this.canvas = canvas;
    this.onStreamEnded = options?.onStreamEnded;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Não foi possível obter o contexto 2D do canvas de pré-visualização.');
    }
    this.ctx = context;

    const base = import.meta.env.BASE_URL.endsWith('/')
      ? import.meta.env.BASE_URL
      : `${import.meta.env.BASE_URL}/`;
    const localWasmAbsolute = new URL(`${base}mediapipe/wasm`, window.location.href).href.replace(/\/$/, '');
    this.wasmBasePath = options?.wasmBasePath ?? localWasmAbsolute;
    this.modelAssetPath = options?.modelAssetPath ?? DEFAULT_MODEL_URL;
  }

  public get isRunning(): boolean {
    return this.running;
  }

  public async start(): Promise<void> {
    if (!window.isSecureContext) {
      throw new HandTrackerError({
        code: 'insecure-context',
        title: 'Ligação não segura',
        message: 'O acesso à câmara apenas está disponível em localhost ou HTTPS.',
        tip: 'Aceda à página através de http://localhost ou configure HTTPS no servidor.',
      });
    }

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      throw new HandTrackerError({
        code: 'unsupported',
        title: 'Browser sem suporte para câmara',
        message: 'Este browser não suporta a API getUserMedia necessária para captar vídeo.',
        tip: 'Utilize uma versão recente do Chrome, Edge, Firefox ou Safari.',
      });
    }

    // 1. Pedir resolução reduzida (480x360) suficiente para MediaPipe e muito mais rápida no telemóvel
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: 'user',
          width: { ideal: 480, max: 640 },
          height: { ideal: 360, max: 480 },
        },
      });
    } catch (firstError) {
      const name = (firstError as { name?: string } | null)?.name ?? '';
      if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError' || name === 'NotFoundError') {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
        } catch (fallbackError) {
          throw new HandTrackerError(classifyCameraError(fallbackError), fallbackError);
        }
      } else {
        throw new HandTrackerError(classifyCameraError(firstError), firstError);
      }
    }

    this.stream = stream;
    this.video.playsInline = true;
    this.video.muted = true;
    this.video.setAttribute('playsinline', '');
    this.video.setAttribute('webkit-playsinline', '');
    this.video.srcObject = stream;
    for (const track of stream.getVideoTracks()) {
      track.addEventListener(
        'ended',
        () => {
          if (this.running && this.stream === stream) {
            this.onStreamEnded?.();
          }
        },
        { once: true },
      );
    }

    try {
      await this.video.play();
    } catch (error) {
      this.stopStream();
      throw new HandTrackerError(
        {
          ...classifyCameraError(error),
          tip: `Detalhe técnico: ${formatRawError(error)}`,
        },
        error,
      );
    }

    // 2. Carregar modelo HandLandmarker apenas uma vez
    if (!this.landmarker) {
      try {
        this.landmarker = await this.createLandmarker();
      } catch (error) {
        this.stopStream();
        throw new HandTrackerError(
          {
            code: 'model-load-failed',
            title: 'Falha ao carregar o modelo de visão',
            message:
              'A câmara abriu, mas não foi possível inicializar o MediaPipe HandLandmarker neste dispositivo.',
            tip: `Verifique a ligação à internet e tente novamente. Detalhe: ${formatRawError(error)}`,
          },
          error,
        );
      }
    }

    this.lastVideoTime = -1;
    this.lastDetectMs = -Infinity;
    this.running = true;
    this.syncCanvasSize();
  }

  private async createLandmarker(): Promise<HandLandmarker> {
    const wasmSources = [DEFAULT_WASM_CDN, this.wasmBasePath];
    let lastError: unknown;

    const commonOptions = {
      runningMode: 'VIDEO' as const,
      numHands: 1,
      minHandDetectionConfidence: 0.6,
      minHandPresenceConfidence: 0.6,
      minTrackingConfidence: 0.6,
    };

    for (const wasmUrl of wasmSources) {
      try {
        const vision = await FilesetResolver.forVisionTasks(wasmUrl);
        try {
          return await HandLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: this.modelAssetPath,
              delegate: 'GPU',
            },
            ...commonOptions,
          });
        } catch {
          return await HandLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: this.modelAssetPath,
              delegate: 'CPU',
            },
            ...commonOptions,
          });
        }
      } catch (error) {
        lastError = error;
      }
    }

    throw lastError ?? new Error('Falha ao inicializar MediaPipe HandLandmarker.');
  }

  /**
   * Deteta os landmarks da mão no frame atual do vídeo.
   * Devolve `undefined` se o frame ainda não mudou desde a última análise,
   * `null` se não houver mão visível, ou o array dos 21 landmarks.
   */
  public detect(timestampMs: number): HandLandmark[] | null | undefined {
    if (!this.running || !this.landmarker) {
      return null;
    }

    if (this.video.readyState < 2 || this.video.videoWidth === 0) {
      return undefined;
    }

    // Desacoplar MediaPipe (~28 FPS) do render loop do Three.js (60+ FPS)
    if (timestampMs - this.lastDetectMs < HandTracker.MIN_DETECT_INTERVAL_MS) {
      return undefined;
    }

    if (this.video.currentTime === this.lastVideoTime) {
      return undefined;
    }

    this.lastVideoTime = this.video.currentTime;
    this.lastDetectMs = timestampMs;
    const result = this.landmarker.detectForVideo(this.video, timestampMs);
    const firstHand: NormalizedLandmark[] | undefined = result.landmarks[0];

    if (!firstHand || firstHand.length < 21) {
      return null;
    }

    return firstHand;
  }

  public syncCanvasSize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const targetW = Math.max(1, Math.round(rect.width * dpr));
    const targetH = Math.max(1, Math.round(rect.height * dpr));

    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }
  }

  public clearCanvas(): void {
    this.syncCanvasSize();
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  /**
   * Desenha o esqueleto e os 21 landmarks espelhados, respeitando o recorte `object-fit: cover`
   * do vídeo para manter alinhamento exato sobre a imagem.
   */
  public drawLandmarks(landmarks: readonly HandLandmark[] | null, options: DrawHandOptions): void {
    this.syncCanvasSize();
    const ctx = this.ctx;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const width = this.canvas.width / dpr;
    const height = this.canvas.height / dpr;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    if (!landmarks || landmarks.length < 21) {
      ctx.restore();
      return;
    }

    const vw = this.video.videoWidth || width;
    const vh = this.video.videoHeight || height;
    const scale = Math.max(width / vw, height / vh);
    const renderW = vw * scale;
    const renderH = vh * scale;
    const offsetX = (width - renderW) * 0.5;
    const offsetY = (height - renderH) * 0.5;

    const project = (lm: HandLandmark): { x: number; y: number } => ({
      x: offsetX + (1 - lm.x) * renderW,
      y: offsetY + lm.y * renderH,
    });

    if (options.minimalMode) {
      const tip = project(landmarks[8]);
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 10, 0, Math.PI * 2);
      ctx.fillStyle = `${options.accentColor}44`;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.restore();
      return;
    }

    const points = landmarks.map(project);

    // Linhas do esqueleto
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = options.isPinching
      ? 'rgba(62, 226, 168, 0.72)'
      : options.isOpenHand
        ? `${options.accentColor}b8`
        : 'rgba(226, 232, 240, 0.56)';

    ctx.beginPath();
    for (const [startIdx, endIdx] of HAND_CONNECTIONS) {
      const a = points[startIdx];
      const b = points[endIdx];
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();

    // Linha destacada entre polegar (4) e indicador (8) para feedback visual imediato da pinça
    const p4 = points[4];
    const p8 = points[8];
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(p4.x, p4.y);
    ctx.lineTo(p8.x, p8.y);
    ctx.lineWidth = options.isPinching ? 3 : 1.5;
    if (!options.isPinching) {
      ctx.setLineDash([4, 3]);
    }
    ctx.strokeStyle = options.isPinching ? '#3ee2a8' : 'rgba(240, 179, 94, 0.8)';
    ctx.stroke();
    ctx.restore();

    // Pontos (landmarks)
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const isPinchPoint = i === 4 || i === 8;
      const isTip = FINGERTIP_INDICES.has(i);

      if (isPinchPoint) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, options.isPinching ? 7.5 : 5.5, 0, Math.PI * 2);
        ctx.fillStyle = options.isPinching
          ? 'rgba(62, 226, 168, 0.28)'
          : 'rgba(240, 179, 94, 0.22)';
        ctx.fill();

        ctx.beginPath();
        ctx.arc(p.x, p.y, 3.6, 0, Math.PI * 2);
        ctx.fillStyle = options.isPinching ? '#3ee2a8' : options.accentColor;
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = '#07090e';
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, isTip ? 3 : 2.1, 0, Math.PI * 2);
        ctx.fillStyle = isTip ? '#f8fafc' : 'rgba(226, 232, 240, 0.82)';
        ctx.fill();
      }
    }

    ctx.restore();
  }

  public stop(): void {
    this.running = false;
    this.lastVideoTime = -1;
    this.stopStream();
    this.clearCanvas();
  }

  private stopStream(): void {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    if (this.video.srcObject) {
      this.video.srcObject = null;
    }
  }

  public dispose(): void {
    this.stop();
    if (this.landmarker) {
      this.landmarker.close();
      this.landmarker = null;
    }
  }
}
