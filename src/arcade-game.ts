import * as THREE from 'three';
import { splitGeometryByXZPlane, type SplitHalves } from './split-geometry';

export type TargetKind = 'crystal' | 'orb' | 'gold' | 'bomb' | 'ice' | 'heart' | 'boss';
export type FeverLevel = 0 | 1 | 2;

export interface ArcadeStats {
  active: boolean;
  score: number;
  bestScore: number;
  combo: number;
  maxCombo: number;
  slicedCount: number;
  timeRemainingSec: number;
  lives: number;
  feverLevel: FeverLevel;
  slowMoActive: boolean;
  gameOver: boolean;
}

export interface ArcadeCallbacks {
  onSlice: (kind: TargetKind, points: number, combo: number, multiCount: number) => void;
  onBomb: () => void;
  onIceSlowMo?: () => void;
  onHeartHeal?: () => void;
  onBossHit?: (remainingHp: number) => void;
  onBossBreak?: () => void;
  onFeverChange: (level: FeverLevel) => void;
  onGameOver: (stats: ArcadeStats) => void;
}

interface PooledTarget {
  kind: TargetKind;
  mesh: THREE.Group;
  velocity: THREE.Vector3;
  rotSpeed: THREE.Vector3;
  radius: number;
  baseColor: number;
  innerGlowColor: number;
  hp: number;
  maxHp: number;
  lastHitMs: number;
  active: boolean;
  // Estado exclusivo do Boss (ignorado nos restantes alvos)
  bossPhase: 'rise' | 'hover' | 'escape';
  bossHoverSec: number;
  bossClock: number;
  bossSeed: number;
}

interface PooledHalf {
  group: THREE.Group;
  shell: THREE.Mesh;
  cap: THREE.Mesh;
  shellMat: THREE.MeshStandardMaterial;
  capMat: THREE.MeshBasicMaterial;
  velocity: THREE.Vector3;
  rotSpeed: THREE.Vector3;
  life: number;
  maxLife: number;
  active: boolean;
}

interface PooledFlash {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  active: boolean;
}

interface ShardState {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  rotVel: THREE.Vector3;
  life: number;
  maxLife: number;
  active: boolean;
}

interface TrailPoint {
  x: number;
  y: number;
  t: number;
}

interface BladeSample {
  x: number;
  y: number;
  t: number;
}

interface FloatingText {
  text: string;
  x: number;
  y: number;
  color: string;
  scale: number;
  life: number;
  maxLife: number;
}

const BEST_SCORE_STORAGE_KEY = 'montra3d_arcade_best_v1';
const ROUND_DURATION_SEC = 60;
const INITIAL_LIVES = 3;
const GRAVITY = -7.8;

const MAX_SHARDS = 180;
const MAX_HALVES = 32;
const MAX_FLASHES = 10;
const RIBBON_POINTS = 18;
const TRAIL_LIFETIME_MS = 170;
const BLADE_WORLD_Z = 2.0;

/** Pontos base por alvo normal (multiplicados pelo combo). */
const POINTS_BY_KIND: Partial<Record<TargetKind, number>> = {
  orb: 100,
  crystal: 150,
  gold: 300,
};

// Bombas mais justas
const BOMB_GRACE_SEC = 4; // sem bombas nos primeiros segundos da ronda
const MAX_ACTIVE_BOMBS = 2;
const BOMB_HIT_SCALE = 1.0; // colisão igual ao corpo da bomba (alvos normais têm margem extra: 1.28)
const BOMB_MIN_BLADE_SPEED = 0.35; // alturas de ecrã/s: só ignora um dedo praticamente parado
const BLADE_SPEED_WINDOW_MS = 120; // janela para medir a velocidade (suaviza o ritmo da câmara)

// Boss
const BOSS_MAX_HP = 10;
const BOSS_SPAWN_AT_SEC = 24; // aparece quando faltam 24 s
const BOSS_HOVER_SEC = 13; // tempo a pairar antes de fugir
const BOSS_HIT_COOLDOWN_MS = 90;
const BOSS_POINTS = 2000;

function vibrate(pattern: number | number[]): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignorar browsers sem suporte (ex.: iOS Safari)
  }
}

export class ArcadeGame {
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly overlayCanvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly callbacks: ArcadeCallbacks;

  private readonly group = new THREE.Group();

  // Pools pré-alocados (zero alocações em runtime)
  private readonly targetPool: PooledTarget[] = [];
  private readonly halfPool: PooledHalf[] = [];
  private readonly flashPool: PooledFlash[] = [];
  private readonly shardStates: ShardState[] = [];
  private readonly shardInstanced: THREE.InstancedMesh;
  private readonly shardMaterial: THREE.MeshBasicMaterial;
  private shardCursor = 0;

  // Lâmina 3D em fita cónica (Ribbon Mesh com AdditiveBlending)
  private readonly ribbonMesh: THREE.Mesh;
  private readonly ribbonGeo: THREE.BufferGeometry;
  private readonly ribbonMat: THREE.MeshBasicMaterial;
  private readonly ribbonPositions: Float32Array;
  private readonly ribbonColors: Float32Array;
  private readonly tipGlowMesh: THREE.Mesh;
  private readonly tipGlowMat: THREE.MeshBasicMaterial;

  // Geometrias partilhadas
  private readonly orbGeo = new THREE.IcosahedronGeometry(0.38, 1);
  private readonly crystalGeo = new THREE.OctahedronGeometry(0.42, 0);
  private readonly goldGeo = new THREE.DodecahedronGeometry(0.36, 0);
  private readonly bombGeo = new THREE.SphereGeometry(0.38, 16, 16);
  private readonly spikeGeo = new THREE.ConeGeometry(0.08, 0.22, 6);
  private readonly iceRingGeo = new THREE.TorusGeometry(0.5, 0.032, 8, 28);
  private readonly heartGeo: THREE.ExtrudeGeometry;
  private readonly bossGeo = new THREE.OctahedronGeometry(0.86, 0);
  private readonly bossRingGeo = new THREE.TorusGeometry(1.1, 0.04, 10, 40);
  /** Metades pré-cortadas com a forma real de cada alvo. */
  private readonly halfGeos: Record<TargetKind, SplitHalves>;
  private readonly flashGeo = new THREE.PlaneGeometry(1.9, 0.11);
  private readonly shardGeo = new THREE.TetrahedronGeometry(0.095, 0);
  private readonly tipGlowGeo = new THREE.CircleGeometry(0.11, 16);

  // Materiais partilhados para os alvos do pool
  private readonly targetMaterials: THREE.Material[] = [];
  private readonly bossCoreMat: THREE.MeshStandardMaterial;

  // Estado de jogo
  private active = false;
  private gameOver = false;
  private score = 0;
  private bestScore = 0;
  private combo = 1;
  private maxCombo = 1;
  private slicedCount = 0;
  private lives = INITIAL_LIVES;
  private timeRemainingSec = ROUND_DURATION_SEC;
  private feverLevel: FeverLevel = 0;
  private slowMoRemainingSec = 0;
  private bossSpawnedThisRound = false;
  private spawnCooldown = 0.6;
  private lastSliceTimeMs = -10000;
  private hitStopRemainingSec = 0;
  private screenShake = 0;
  private strokeSliceCount = 0;
  private lastStrokeSliceMs = -10000;
  private lastPopX = 0.5;
  private lastPopY = 0.5;
  private elapsed = 0;

  // Estado da lâmina / colisão contínua
  private trail: TrailPoint[] = [];
  private pendingSamples: BladeSample[] = [];
  private lastBladeNormX: number | null = null;
  private lastBladeNormY: number | null = null;
  /** A lâmina está dentro do Boss: cada golpe exige entrar de novo (não vale "esfregar"). */
  private bladeInsideBoss = false;
  private pointerActive = false;
  private popups: FloatingText[] = [];

  // Scratch vectors/matrices para zero garbage collection
  private readonly _projVec = new THREE.Vector3();
  private readonly _worldA = new THREE.Vector3();
  private readonly _worldB = new THREE.Vector3();
  private readonly _dir = new THREE.Vector3();
  private readonly _dummyQuat = new THREE.Quaternion();
  private readonly _dummyScale = new THREE.Vector3();
  private readonly _dummyMat4 = new THREE.Matrix4();
  private readonly _colorHead = new THREE.Color(0xffffff);
  private readonly _colorTail = new THREE.Color(0x38bdf8);
  private readonly _colorTmp = new THREE.Color();
  private readonly _shardColorTmp = new THREE.Color();
  private readonly _zeroMat4 = new THREE.Matrix4().makeScale(0, 0, 0);

  private readonly bombGlowMat: THREE.MeshStandardMaterial;

  constructor(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    overlayCanvas: HTMLCanvasElement,
    callbacks: ArcadeCallbacks,
  ) {
    this.scene = scene;
    this.camera = camera;
    this.overlayCanvas = overlayCanvas;
    const ctx = overlayCanvas.getContext('2d');
    if (!ctx) {
      throw new Error('Não foi possível criar contexto 2D para os popups do jogo.');
    }
    this.ctx = ctx;
    this.callbacks = callbacks;

    try {
      const saved = window.localStorage.getItem(BEST_SCORE_STORAGE_KEY);
      if (saved) {
        this.bestScore = Math.max(0, Number.parseInt(saved, 10) || 0);
      }
    } catch {
      // Ignorar caso localStorage esteja bloqueado
    }

    // Geometria 3D de coração para o power-up de vida extra
    const heartShape = new THREE.Shape();
    heartShape.moveTo(0, -0.26);
    heartShape.bezierCurveTo(0.28, -0.05, 0.42, 0.22, 0.19, 0.34);
    heartShape.bezierCurveTo(0.08, 0.39, 0, 0.28, 0, 0.22);
    heartShape.bezierCurveTo(0, 0.28, -0.08, 0.39, -0.19, 0.34);
    heartShape.bezierCurveTo(-0.42, 0.22, -0.28, -0.05, 0, -0.26);
    this.heartGeo = new THREE.ExtrudeGeometry(heartShape, {
      depth: 0.18,
      bevelEnabled: true,
      bevelSegments: 2,
      steps: 1,
      bevelSize: 0.04,
      bevelThickness: 0.04,
    });
    this.heartGeo.center();

    // Pré-cortar cada modelo ao meio (uma vez) para as metades terem a forma certa
    const bossScaledGeo = this.bossGeo.clone();
    bossScaledGeo.scale(0.92, 1.18, 0.92); // igual à escala do núcleo do Boss
    const crystalHalves = splitGeometryByXZPlane(this.crystalGeo);
    this.halfGeos = {
      orb: splitGeometryByXZPlane(this.orbGeo),
      crystal: crystalHalves,
      ice: crystalHalves,
      gold: splitGeometryByXZPlane(this.goldGeo),
      bomb: splitGeometryByXZPlane(this.bombGeo),
      heart: splitGeometryByXZPlane(this.heartGeo),
      boss: splitGeometryByXZPlane(bossScaledGeo),
    };
    bossScaledGeo.dispose();

    // Materiais leves (sem transmission nem clearcoat)
    const bombMat = new THREE.MeshStandardMaterial({
      color: 0x181c26,
      metalness: 0.78,
      roughness: 0.34,
    });
    this.bombGlowMat = new THREE.MeshStandardMaterial({
      color: 0xff4b4b,
      emissive: 0xdc2626,
      emissiveIntensity: 2.0,
    });
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xfde047,
      emissive: 0xd97706,
      emissiveIntensity: 0.95,
      metalness: 0.92,
      roughness: 0.18,
    });
    const crystalMat = new THREE.MeshStandardMaterial({
      color: 0x7ef2ff,
      emissive: 0x0891b2,
      emissiveIntensity: 0.9,
      metalness: 0.35,
      roughness: 0.14,
      flatShading: true,
    });
    const orbMat = new THREE.MeshStandardMaterial({
      color: 0xfb923c,
      emissive: 0xea580c,
      emissiveIntensity: 0.85,
      metalness: 0.65,
      roughness: 0.22,
    });
    const iceMat = new THREE.MeshStandardMaterial({
      color: 0xe0f2fe,
      emissive: 0x38bdf8,
      emissiveIntensity: 1.35,
      metalness: 0.45,
      roughness: 0.08,
      flatShading: true,
    });
    const heartMat = new THREE.MeshStandardMaterial({
      color: 0xfb7185,
      emissive: 0xe11d48,
      emissiveIntensity: 1.15,
      metalness: 0.35,
      roughness: 0.2,
    });
    this.bossCoreMat = new THREE.MeshStandardMaterial({
      color: 0xf5d0fe,
      emissive: 0xc026d3,
      emissiveIntensity: 1.25,
      metalness: 0.65,
      roughness: 0.14,
      flatShading: true,
    });
    this.targetMaterials.push(
      bombMat,
      this.bombGlowMat,
      goldMat,
      crystalMat,
      orbMat,
      iceMat,
      heartMat,
      this.bossCoreMat,
    );

    // Pré-criar pool fixo de alvos
    this.populateTargetPool('orb', 10, orbMat, 0xe8795f, 0xffd0b0);
    this.populateTargetPool('crystal', 8, crystalMat, 0x57d7e8, 0xd4fbff);
    this.populateTargetPool('gold', 6, goldMat, 0xfbbf24, 0xfff7c2);
    this.populateTargetPool('bomb', 8, bombMat, 0xef4444, 0xff7070);
    this.populateTargetPool('ice', 2, iceMat, 0x7dd3fc, 0xf0f9ff);
    this.populateTargetPool('heart', 2, heartMat, 0xfb7185, 0xffe4e6);
    this.populateTargetPool('boss', 1, this.bossCoreMat, 0xd946ef, 0xfdf4ff);

    // Pré-criar pool fixo de metades de corte
    for (let i = 0; i < MAX_HALVES; i++) {
      const halfGroup = new THREE.Group();
      const shellMat = new THREE.MeshStandardMaterial({
        color: 0x57d7e8,
        emissive: 0x0891b2,
        emissiveIntensity: 0.65,
        metalness: 0.55,
        roughness: 0.22,
        flatShading: true,
        transparent: true,
        opacity: 1,
      });
      const capMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.95,
        side: THREE.DoubleSide,
      });
      const shell = new THREE.Mesh(this.halfGeos.orb.top, shellMat);
      const cap = new THREE.Mesh(this.halfGeos.orb.cap, capMat);
      halfGroup.add(shell, cap);
      halfGroup.visible = false;
      this.group.add(halfGroup);

      this.halfPool.push({
        group: halfGroup,
        shell,
        cap,
        shellMat,
        capMat,
        velocity: new THREE.Vector3(),
        rotSpeed: new THREE.Vector3(),
        life: 0,
        maxLife: 0.65,
        active: false,
      });
    }

    // Pré-criar pool de flashes de corte
    for (let i = 0; i < MAX_FLASHES; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.flashGeo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this.flashPool.push({ mesh, material: mat, life: 0, maxLife: 0.11, active: false });
    }

    // Único InstancedMesh para TODOS os estilhaços 3D
    this.shardMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
    });
    this.shardInstanced = new THREE.InstancedMesh(this.shardGeo, this.shardMaterial, MAX_SHARDS);
    this.shardInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shardInstanced.frustumCulled = false;

    const initColor = new THREE.Color(0xffffff);
    for (let i = 0; i < MAX_SHARDS; i++) {
      this.shardInstanced.setMatrixAt(i, this._zeroMat4);
      this.shardInstanced.setColorAt(i, initColor);
      this.shardStates.push({
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        rotVel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.6,
        active: false,
      });
    }
    this.shardInstanced.instanceMatrix.needsUpdate = true;
    if (this.shardInstanced.instanceColor) {
      this.shardInstanced.instanceColor.needsUpdate = true;
    }
    this.group.add(this.shardInstanced);

    // Construir Ribbon Mesh 3D para a lâmina (2 vértices por ponto, AdditiveBlending)
    const vertexCount = RIBBON_POINTS * 2;
    this.ribbonPositions = new Float32Array(vertexCount * 3);
    this.ribbonColors = new Float32Array(vertexCount * 3);
    const indices: number[] = [];
    for (let i = 0; i < RIBBON_POINTS - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }

    this.ribbonGeo = new THREE.BufferGeometry();
    this.ribbonGeo.setAttribute('position', new THREE.BufferAttribute(this.ribbonPositions, 3));
    this.ribbonGeo.setAttribute('color', new THREE.BufferAttribute(this.ribbonColors, 3));
    this.ribbonGeo.setIndex(indices);
    this.ribbonGeo.setDrawRange(0, 0);

    this.ribbonMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.ribbonMesh = new THREE.Mesh(this.ribbonGeo, this.ribbonMat);
    this.ribbonMesh.frustumCulled = false;
    this.group.add(this.ribbonMesh);

    this.tipGlowMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.tipGlowMesh = new THREE.Mesh(this.tipGlowGeo, this.tipGlowMat);
    this.tipGlowMesh.visible = false;
    this.group.add(this.tipGlowMesh);

    this.group.visible = false;
    this.scene.add(this.group);
  }

  private populateTargetPool(
    kind: TargetKind,
    count: number,
    mat: THREE.Material,
    baseColor: number,
    innerGlowColor: number,
  ): void {
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Group();
      if (kind === 'bomb') {
        mesh.add(new THREE.Mesh(this.bombGeo, mat));
        for (let s = 0; s < 6; s++) {
          const spike = new THREE.Mesh(this.spikeGeo, this.bombGlowMat);
          const angle = (s / 6) * Math.PI * 2;
          spike.position.set(Math.cos(angle) * 0.39, Math.sin(angle) * 0.39, 0);
          spike.rotation.z = angle - Math.PI / 2;
          mesh.add(spike);
        }
      } else if (kind === 'gold') {
        mesh.add(new THREE.Mesh(this.goldGeo, mat));
      } else if (kind === 'crystal') {
        mesh.add(new THREE.Mesh(this.crystalGeo, mat));
      } else if (kind === 'ice') {
        mesh.add(new THREE.Mesh(this.crystalGeo, mat));
        const ring = new THREE.Mesh(this.iceRingGeo, mat);
        ring.rotation.x = Math.PI / 2.6;
        mesh.add(ring);
      } else if (kind === 'heart') {
        mesh.add(new THREE.Mesh(this.heartGeo, mat));
      } else if (kind === 'boss') {
        const core = new THREE.Mesh(this.bossGeo, mat);
        core.scale.set(0.92, 1.18, 0.92);
        mesh.add(core);
        const ringA = new THREE.Mesh(this.bossRingGeo, mat);
        ringA.rotation.x = Math.PI / 2.2;
        const ringB = new THREE.Mesh(this.bossRingGeo, mat);
        ringB.rotation.y = Math.PI / 2.4;
        ringB.scale.setScalar(0.86);
        mesh.add(ringA, ringB);
      } else {
        mesh.add(new THREE.Mesh(this.orbGeo, mat));
      }
      mesh.visible = false;
      this.group.add(mesh);

      const maxHp = kind === 'boss' ? BOSS_MAX_HP : 1;
      const radius =
        kind === 'boss' ? 0.95 : kind === 'crystal' || kind === 'ice' ? 0.45 : 0.41;

      this.targetPool.push({
        kind,
        mesh,
        velocity: new THREE.Vector3(),
        rotSpeed: new THREE.Vector3(),
        radius,
        baseColor,
        innerGlowColor,
        hp: maxHp,
        maxHp,
        lastHitMs: -10000,
        active: false,
        bossPhase: 'rise',
        bossHoverSec: 0,
        bossClock: 0,
        bossSeed: 0,
      });
    }
  }

  public get isActive(): boolean {
    return this.active;
  }

  public getStats(): ArcadeStats {
    return {
      active: this.active,
      score: this.score,
      bestScore: this.bestScore,
      combo: this.combo,
      maxCombo: this.maxCombo,
      slicedCount: this.slicedCount,
      timeRemainingSec: this.timeRemainingSec,
      lives: this.lives,
      feverLevel: this.feverLevel,
      slowMoActive: this.slowMoRemainingSec > 0,
      gameOver: this.gameOver,
    };
  }

  public start(): void {
    this.resetPools();
    this.active = true;
    this.gameOver = false;
    this.score = 0;
    this.combo = 1;
    this.maxCombo = 1;
    this.slicedCount = 0;
    this.lives = INITIAL_LIVES;
    this.timeRemainingSec = ROUND_DURATION_SEC;
    this.slowMoRemainingSec = 0;
    this.bossSpawnedThisRound = false;
    this.spawnCooldown = 0.28;
    this.hitStopRemainingSec = 0;
    this.screenShake = 0;
    this.strokeSliceCount = 0;
    this.setFeverLevel(0);
    this.trail = [];
    this.pendingSamples = [];
    this.lastBladeNormX = null;
    this.lastBladeNormY = null;
    this.bladeInsideBoss = false;
    this.pointerActive = false;
    this.popups = [];
    this.group.visible = true;
    this.ribbonGeo.setDrawRange(0, 0);
    this.tipGlowMesh.visible = false;
    this.syncCanvasSize();
  }

  public stop(): void {
    this.active = false;
    this.gameOver = false;
    this.group.visible = false;
    this.setFeverLevel(0);
    this.resetPools();
    this.trail = [];
    this.pendingSamples = [];
    this.lastBladeNormX = null;
    this.lastBladeNormY = null;
    this.pointerActive = false;
    this.popups = [];
    this.ribbonGeo.setDrawRange(0, 0);
    this.tipGlowMesh.visible = false;
    this.camera.position.x = 0;
    this.camera.position.y = 0.35;
    this.clearOverlay();
  }

  /**
   * Regista um ponto intermédio da lâmina (suporta getCoalescedEvents e One Euro Filter).
   */
  public pushBladeSample(normX: number, normY: number, nowMs: number): void {
    if (!this.active || this.gameOver) return;
    this.pointerActive = true;
    this.pendingSamples.push({ x: normX, y: normY, t: nowMs });
    this.trail.push({ x: normX, y: normY, t: nowMs });

    const cutoff = nowMs - TRAIL_LIFETIME_MS;
    while (this.trail.length > 0 && this.trail[0].t < cutoff) {
      this.trail.shift();
    }
    while (this.trail.length > RIBBON_POINTS) {
      this.trail.shift();
    }
  }

  public clearBlade(): void {
    this.pointerActive = false;
    this.lastBladeNormX = null;
    this.lastBladeNormY = null;
    this.bladeInsideBoss = false;
    this.pendingSamples.length = 0;
    this.strokeSliceCount = 0;
    this.tipGlowMesh.visible = false;
  }

  public update(dtSeconds: number, nowMs: number): void {
    if (!this.active) return;

    const rawDt = Math.min(Math.max(dtSeconds, 0.001), 0.05);
    this.elapsed += rawDt;

    // Pulsação leve das bombas
    this.bombGlowMat.emissiveIntensity = 1.65 + Math.sin(this.elapsed * 9.5) * 0.75;

    // Processar sempre as colisões contínuas da lâmina (mesmo durante hit-stop para responsividade)
    if (!this.gameOver) {
      this.processSweptCollisions(nowMs);
    }

    // Atualizar fita 3D da lâmina continuamente a 60+ FPS
    this.updateRibbonMesh(nowMs);

    // Micro-pausa de impacto (Hit-stop ~40 ms) congela apenas a física
    if (this.hitStopRemainingSec > 0) {
      this.hitStopRemainingSec = Math.max(0, this.hitStopRemainingSec - rawDt);
      this.updateCameraShake(rawDt);
      this.drawPopups(rawDt);
      return;
    }

    const dt = rawDt;
    if (this.slowMoRemainingSec > 0) {
      this.slowMoRemainingSec = Math.max(0, this.slowMoRemainingSec - rawDt);
    }
    const simDt = this.slowMoRemainingSec > 0 ? dt * 0.38 : dt;

    if (!this.gameOver) {
      this.timeRemainingSec = Math.max(0, this.timeRemainingSec - dt);
      if (this.timeRemainingSec <= 0) {
        this.finishRound();
      }

      // Lançar Alvo Gigante (Boss) uma vez por ronda na reta final
      if (
        !this.bossSpawnedThisRound &&
        this.timeRemainingSec <= BOSS_SPAWN_AT_SEC &&
        this.timeRemainingSec > 6
      ) {
        this.bossSpawnedThisRound = true;
        this.spawnBoss();
      }

      // Reset de combo após 2.0s sem cortar nenhum alvo (mais tolerante em câmara lenta)
      const comboGraceMs = this.slowMoRemainingSec > 0 ? 3200 : 2000;
      if (this.combo > 1 && nowMs - this.lastSliceTimeMs > comboGraceMs) {
        this.combo = 1;
        this.setFeverLevel(0);
      }

      // Lançar novas ondas com dificuldade progressiva
      this.spawnCooldown -= dt;
      if (this.spawnCooldown <= 0) {
        this.spawnWave();
        const progress = 1 - this.timeRemainingSec / ROUND_DURATION_SEC;
        this.spawnCooldown = Math.max(0.48, 1.2 - progress * 0.62) + Math.random() * 0.24;
      }
    }

    // Atualizar alvos ativos no pool (com fator câmara lenta do Cristal de Gelo)
    for (let i = 0; i < this.targetPool.length; i++) {
      const t = this.targetPool[i];
      if (!t.active) continue;

      if (t.kind === 'boss') {
        this.updateBoss(t, simDt);
      } else {
        t.velocity.y += GRAVITY * simDt;
        t.mesh.position.addScaledVector(t.velocity, simDt);
        t.mesh.rotation.x += t.rotSpeed.x * simDt;
        t.mesh.rotation.y += t.rotSpeed.y * simDt;
        t.mesh.rotation.z += t.rotSpeed.z * simDt;
      }

      if (t.mesh.position.y < -4.5) {
        t.active = false;
        t.mesh.visible = false;
      }
    }

    // Pulsação do brilho do Boss
    this.bossCoreMat.emissiveIntensity = 1.15 + Math.sin(this.elapsed * 7) * 0.45;

    // Atualizar metades de corte no pool
    for (let i = 0; i < this.halfPool.length; i++) {
      const h = this.halfPool[i];
      if (!h.active) continue;
      h.life -= simDt;
      if (h.life <= 0) {
        h.active = false;
        h.group.visible = false;
        continue;
      }
      h.velocity.y += GRAVITY * 0.9 * simDt;
      h.group.position.addScaledVector(h.velocity, simDt);
      h.group.rotation.x += h.rotSpeed.x * simDt;
      h.group.rotation.y += h.rotSpeed.y * simDt;
      h.group.rotation.z += h.rotSpeed.z * simDt;
      const alpha = Math.min(1, h.life / (h.maxLife * 0.55));
      h.shellMat.opacity = alpha;
      h.capMat.opacity = alpha;
    }

    // Atualizar flashes de corte
    for (let i = 0; i < this.flashPool.length; i++) {
      const f = this.flashPool[i];
      if (!f.active) continue;
      f.life -= dt;
      if (f.life <= 0) {
        f.active = false;
        f.mesh.visible = false;
        continue;
      }
      const p = f.life / f.maxLife;
      f.material.opacity = p * 0.95;
      f.mesh.scale.set(1.0 + (1 - p) * 0.45, p * 1.15, 1);
    }

    // Atualizar InstancedMesh dos estilhaços (também em câmara lenta com Cristal de Gelo)
    let shardDirty = false;
    for (let i = 0; i < MAX_SHARDS; i++) {
      const s = this.shardStates[i];
      if (!s.active) continue;
      shardDirty = true;
      s.life -= simDt;
      if (s.life <= 0) {
        s.active = false;
        this.shardInstanced.setMatrixAt(i, this._zeroMat4);
        continue;
      }
      s.vel.y += GRAVITY * 0.85 * simDt;
      s.pos.addScaledVector(s.vel, simDt);
      s.rot.x += s.rotVel.x * simDt;
      s.rot.y += s.rotVel.y * simDt;
      const scale = Math.max(0.01, s.life / s.maxLife);
      this._dummyQuat.setFromEuler(s.rot);
      this._dummyScale.setScalar(scale);
      this._dummyMat4.compose(s.pos, this._dummyQuat, this._dummyScale);
      this.shardInstanced.setMatrixAt(i, this._dummyMat4);
    }
    if (shardDirty) {
      this.shardInstanced.instanceMatrix.needsUpdate = true;
    }

    this.updateCameraShake(dt);
    this.drawPopups(dt);
  }

  /**
   * Boss: sobe, paira num percurso em "8" que acelera à medida que perde vida,
   * dá um salto a cada golpe e foge se não for destruído a tempo.
   */
  private updateBoss(t: PooledTarget, dt: number): void {
    const pos = t.mesh.position;
    const rage = 1 + (1 - t.hp / t.maxHp) * 1.3;

    if (t.bossPhase === 'rise') {
      t.velocity.y += GRAVITY * 0.42 * dt;
      pos.addScaledVector(t.velocity, dt);
      if (pos.y >= 0.4 || t.velocity.y <= 0.6) {
        t.bossPhase = 'hover';
        t.bossHoverSec = 0;
      }
    } else if (t.bossPhase === 'hover') {
      t.bossHoverSec += dt;
      t.bossClock += dt * rage;
      const tx = Math.sin(t.bossClock * 1.1 + t.bossSeed) * 1.7;
      const ty = 0.55 + Math.sin(t.bossClock * 1.9 + t.bossSeed * 2) * 0.55;
      const follow = 1 - Math.exp(-4 * dt);
      pos.x += (tx - pos.x) * follow;
      pos.y += (ty - pos.y) * follow;

      if (t.bossHoverSec >= BOSS_HOVER_SEC) {
        t.bossPhase = 'escape';
        t.velocity.set(0, 1.6, 0);
        this.popups.push({
          text: 'O BOSS FUGIU!',
          x: 0.5,
          y: 0.36,
          color: '#f0abfc',
          scale: 1.25,
          life: 1.2,
          maxLife: 1.2,
        });
      }
    } else {
      t.velocity.y += GRAVITY * 0.6 * dt;
      pos.addScaledVector(t.velocity, dt);
    }

    t.mesh.rotation.x += t.rotSpeed.x * dt * rage;
    t.mesh.rotation.y += t.rotSpeed.y * dt * rage;
    t.mesh.rotation.z += t.rotSpeed.z * dt * rage;
  }

  private countActive(kind: TargetKind): number {
    let n = 0;
    for (let i = 0; i < this.targetPool.length; i++) {
      const t = this.targetPool[i];
      if (t.active && t.kind === kind) n++;
    }
    return n;
  }

  /**
   * Velocidade média da lâmina (alturas de ecrã/s) nos últimos BLADE_SPEED_WINDOW_MS,
   * medida sobre o rasto. Uma janela evita que a cadência da câmara (~28 FPS) faça
   * um corte rápido parecer lento em frames isolados.
   */
  private recentBladeSpeed(nowMs: number, aspect: number): number {
    const n = this.trail.length;
    if (n < 2) return 0;
    const windowStart = nowMs - BLADE_SPEED_WINDOW_MS;
    let pathLen = 0;
    let oldestT = this.trail[n - 1].t;
    for (let i = n - 1; i > 0; i--) {
      const p = this.trail[i - 1];
      if (p.t < windowStart) break;
      const q = this.trail[i];
      pathLen += Math.hypot((q.x - p.x) * aspect, q.y - p.y);
      oldestT = p.t;
    }
    const spanSec = Math.max(0.016, (this.trail[n - 1].t - oldestT) / 1000);
    return pathLen / spanSec;
  }

  private processSweptCollisions(nowMs: number): void {
    if (this.pendingSamples.length === 0) return;

    const aspect = Math.max(0.4, this.camera.aspect || 1);
    const halfFovTan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5));
    let slicedInThisBatch = 0;
    const bladeSpeed = this.recentBladeSpeed(nowMs, aspect);

    for (let sIdx = 0; sIdx < this.pendingSamples.length; sIdx++) {
      const curr = this.pendingSamples[sIdx];
      const ax = this.lastBladeNormX ?? curr.x;
      const ay = this.lastBladeNormY ?? curr.y;
      const bx = curr.x;
      const by = curr.y;
      const dx = bx - ax;
      const dy = by - ay;
      const cutAngle = Math.hypot(dx, dy) > 1e-4 ? Math.atan2(-dy, dx) : 0;

      for (let i = 0; i < this.targetPool.length; i++) {
        const t = this.targetPool[i];
        if (!t.active) continue;

        // Projetar alvo para coordenadas normalizadas [0..1]
        this._projVec.copy(t.mesh.position).project(this.camera);
        if (this._projVec.z < -1 || this._projVec.z > 1) continue;
        const sx = (this._projVec.x + 1) * 0.5;
        const sy = (1 - this._projVec.y) * 0.5;

        // Raio projetado real no ecrã (altura normalizada)
        const depth = Math.max(0.5, this.camera.position.z - t.mesh.position.z);
        const projectedRadius = (t.radius / (depth * halfFovTan)) * 0.5;
        const isBomb = t.kind === 'bomb';
        const hitRadius = isBomb
          ? Math.max(0.03, projectedRadius * BOMB_HIT_SCALE)
          : Math.max(0.052, projectedRadius * 1.28);

        // Distância ponto-segmento corrigida pela proporção (aspect ratio)
        const abx = (bx - ax) * aspect;
        const aby = by - ay;
        const apx = (sx - ax) * aspect;
        const apy = sy - ay;
        const abLenSq = abx * abx + aby * aby;
        const projT = abLenSq > 1e-8 ? Math.max(0, Math.min(1, (apx * abx + apy * aby) / abLenSq)) : 0;
        const closestX = abx * projT;
        const closestY = aby * projT;
        const dist = Math.hypot(apx - closestX, apy - closestY);

        const touching = dist <= hitRadius;

        // Boss: só conta golpe ao ENTRAR (cada corte é um movimento novo através dele)
        if (t.kind === 'boss') {
          if (touching && !this.bladeInsideBoss) {
            this.handleHit(t, sx, sy, cutAngle, nowMs);
          }
          this.bladeInsideBoss = touching && t.active;
          continue;
        }

        // Bombas: um dedo parado ou lento não as rebenta
        if (touching && isBomb && bladeSpeed < BOMB_MIN_BLADE_SPEED) {
          continue;
        }

        if (touching) {
          const isNormalSlice =
            t.kind === 'orb' || t.kind === 'crystal' || t.kind === 'gold';
          this.handleHit(t, sx, sy, cutAngle, nowMs);
          if (isNormalSlice) {
            slicedInThisBatch += 1;
          }
        }
      }

      this.lastBladeNormX = bx;
      this.lastBladeNormY = by;
    }

    this.pendingSamples.length = 0;

    if (slicedInThisBatch > 0) {
      if (nowMs - this.lastStrokeSliceMs <= 160) {
        this.strokeSliceCount += slicedInThisBatch;
      } else {
        this.strokeSliceCount = slicedInThisBatch;
      }
      this.lastStrokeSliceMs = nowMs;

      if (this.strokeSliceCount >= 2) {
        const bonus = this.strokeSliceCount === 2 ? 150 : this.strokeSliceCount * 100;
        this.score += bonus;
        const label =
          this.strokeSliceCount === 2
            ? `DUPLO CORTE +${bonus}!`
            : this.strokeSliceCount === 3
              ? `TRIPLO CORTE +${bonus}!`
              : `MULTI-CORTE ×${this.strokeSliceCount} +${bonus}!`;
        this.popups.push({
          text: label,
          x: this.lastPopX,
          y: Math.max(0.18, this.lastPopY - 0.06),
          color: '#ff79c6',
          scale: 1.25,
          life: 1.05,
          maxLife: 1.05,
        });
        // Micro-pausa de impacto (Hit-stop) em cortes múltiplos
        this.hitStopRemainingSec = Math.max(this.hitStopRemainingSec, 0.042);
        vibrate([22, 16, 32]);
      }
    }
  }

  private updateRibbonMesh(nowMs: number): void {
    const cutoff = nowMs - TRAIL_LIFETIME_MS;
    while (this.trail.length > 0 && this.trail[0].t < cutoff) {
      this.trail.shift();
    }

    const n = this.trail.length;
    if (n < 2) {
      this.ribbonGeo.setDrawRange(0, 0);
      this.tipGlowMesh.visible = this.pointerActive && n === 1;
      if (this.tipGlowMesh.visible) {
        this.normToWorldOnBladePlane(this.trail[0].x, this.trail[0].y, this._worldA);
        this.tipGlowMesh.position.copy(this._worldA);
      }
      return;
    }

    // Evolução cromática da lâmina com o combo
    if (this.combo >= 6) {
      this._colorHead.setHex(0xffe4e6);
      this._colorTail.setHex(0xff2e88);
    } else if (this.combo >= 4) {
      this._colorHead.setHex(0xfffbeb);
      this._colorTail.setHex(0xf59e0b);
    } else {
      this._colorHead.setHex(0xffffff);
      this._colorTail.setHex(0x22d3ee);
    }

    this.tipGlowMat.color.copy(this._colorHead);

    for (let i = 0; i < n; i++) {
      const p = this.trail[i];
      const next = this.trail[Math.min(n - 1, i + 1)];
      const prev = this.trail[Math.max(0, i - 1)];

      this.normToWorldOnBladePlane(p.x, p.y, this._worldA);
      this.normToWorldOnBladePlane(next.x, next.y, this._worldB);
      this._dir.subVectors(this._worldB, this._worldA);

      if (this._dir.lengthSq() < 1e-6) {
        this.normToWorldOnBladePlane(prev.x, prev.y, this._worldB);
        this._dir.subVectors(this._worldA, this._worldB);
      }

      const len = Math.hypot(this._dir.x, this._dir.y) || 1;
      const nx = -this._dir.y / len;
      const ny = this._dir.x / len;

      const t = i / (n - 1); // 0 = cauda afilada, 1 = ponta larga
      const widthScale = this.combo >= 6 ? 1.25 : this.combo >= 4 ? 1.12 : 1.0;
      const halfWidth = t * t * 0.14 * widthScale + t * 0.02;

      const vIdx = i * 6;
      this.ribbonPositions[vIdx] = this._worldA.x + nx * halfWidth;
      this.ribbonPositions[vIdx + 1] = this._worldA.y + ny * halfWidth;
      this.ribbonPositions[vIdx + 2] = this._worldA.z;

      this.ribbonPositions[vIdx + 3] = this._worldA.x - nx * halfWidth;
      this.ribbonPositions[vIdx + 4] = this._worldA.y - ny * halfWidth;
      this.ribbonPositions[vIdx + 5] = this._worldA.z;

      this._colorTmp.copy(this._colorTail).lerp(this._colorHead, t).multiplyScalar(t * 0.95);
      this.ribbonColors[vIdx] = this._colorTmp.r;
      this.ribbonColors[vIdx + 1] = this._colorTmp.g;
      this.ribbonColors[vIdx + 2] = this._colorTmp.b;

      this.ribbonColors[vIdx + 3] = this._colorTmp.r;
      this.ribbonColors[vIdx + 4] = this._colorTmp.g;
      this.ribbonColors[vIdx + 5] = this._colorTmp.b;
    }

    const posAttr = this.ribbonGeo.getAttribute('position') as THREE.BufferAttribute;
    const colAttr = this.ribbonGeo.getAttribute('color') as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    this.ribbonGeo.setDrawRange(0, (n - 1) * 6);

    const tip = this.trail[n - 1];
    this.normToWorldOnBladePlane(tip.x, tip.y, this._worldA);
    this.tipGlowMesh.position.copy(this._worldA);
    this.tipGlowMesh.scale.setScalar(0.85 + Math.min(0.7, this.combo * 0.08));
    this.tipGlowMesh.visible = this.pointerActive;
  }

  private normToWorldOnBladePlane(normX: number, normY: number, out: THREE.Vector3): void {
    const ndcX = normX * 2 - 1;
    const ndcY = 1 - normY * 2;
    const dist = Math.max(0.5, this.camera.position.z - BLADE_WORLD_Z);
    const halfH = Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5)) * dist;
    const halfW = halfH * (this.camera.aspect || 1);
    out.set(this.camera.position.x + ndcX * halfW, this.camera.position.y + ndcY * halfH, BLADE_WORLD_Z);
  }

  private spawnWave(): void {
    const progress = 1 - this.timeRemainingSec / ROUND_DURATION_SEC;
    const count = Math.random() < 0.35 + progress * 0.4 ? 2 : 1;
    const bombsAllowed =
      ROUND_DURATION_SEC - this.timeRemainingSec >= BOMB_GRACE_SEC &&
      this.countActive('bomb') < MAX_ACTIVE_BOMBS;
    let bombsThisWave = 0;
    for (let i = 0; i < count; i++) {
      const roll = Math.random();
      let kind: TargetKind = 'orb';
      if (roll < 0.08 && this.lives < INITIAL_LIVES) {
        kind = 'heart';
      } else if (roll < 0.14 && this.slowMoRemainingSec <= 0) {
        kind = 'ice';
      } else if (roll < 0.32) {
        // No máximo 1 bomba por onda; fora disso vira um alvo normal
        if (bombsAllowed && bombsThisWave === 0) {
          kind = 'bomb';
          bombsThisWave++;
        }
      } else if (roll < 0.46) {
        kind = 'gold';
      } else if (roll < 0.74) {
        kind = 'crystal';
      }
      this.spawnFromPool(kind);
    }
  }

  private spawnBoss(): void {
    for (let i = 0; i < this.targetPool.length; i++) {
      const t = this.targetPool[i];
      if (!t.active && t.kind === 'boss') {
        t.hp = t.maxHp;
        t.lastHitMs = -10000;
        t.bossPhase = 'rise';
        t.bossHoverSec = 0;
        t.bossClock = 0;
        t.bossSeed = Math.random() * Math.PI * 2;
        this.bladeInsideBoss = false;
        t.mesh.position.set(0, -2.9, 0.25);
        t.mesh.rotation.set(0.2, 0, 0);
        t.mesh.scale.setScalar(1);
        t.velocity.set((Math.random() - 0.5) * 0.45, 5.2, 0);
        t.rotSpeed.set(0.7, 1.5, 0.4);
        t.active = true;
        t.mesh.visible = true;
        this.popups.push({
          text: `BOSS! CORTA ${t.maxHp}×!`,
          x: 0.5,
          y: 0.42,
          color: '#f0abfc',
          scale: 1.35,
          life: 1.25,
          maxLife: 1.25,
        });
        return;
      }
    }
  }

  private spawnFromPool(kind: TargetKind): void {
    for (let i = 0; i < this.targetPool.length; i++) {
      const t = this.targetPool[i];
      if (!t.active && t.kind === kind) {
        const startX = (Math.random() - 0.5) * 3.1;
        const startZ = (Math.random() - 0.5) * 0.9;
        t.hp = t.maxHp;
        t.lastHitMs = -10000;
        t.mesh.position.set(startX, -3.1, startZ);
        t.mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, 0);
        t.velocity.set(
          -startX * 0.42 + (Math.random() - 0.5) * 1.1,
          6.9 + Math.random() * 1.7,
          (Math.random() - 0.5) * 0.35,
        );
        t.rotSpeed.set(
          (Math.random() - 0.5) * 3.8,
          (Math.random() - 0.5) * 3.8,
          (Math.random() - 0.5) * 3.8,
        );
        t.active = true;
        t.mesh.visible = true;
        return;
      }
    }
  }

  private handleHit(
    target: PooledTarget,
    screenX: number,
    screenY: number,
    cutAngle: number,
    nowMs: number,
  ): void {
    // Alvo Gigante (Boss): precisa de BOSS_MAX_HP cortes distintos antes de rebentar
    if (target.kind === 'boss') {
      if (nowMs - target.lastHitMs < BOSS_HIT_COOLDOWN_MS) {
        return;
      }
      target.lastHitMs = nowMs;
      target.hp -= 1;
      const origin = target.mesh.position;
      this.spawnSlashFlash(origin, cutAngle, 0xfdf4ff);
      this.spawnShards(origin, target.baseColor, 10);

      if (target.hp > 0) {
        if (target.bossPhase === 'hover') {
          // Esquiva: salta para outro ponto do percurso
          target.bossClock += 0.9 + Math.random() * 0.6;
        } else {
          target.velocity.y = Math.max(target.velocity.y, 1.85);
        }
        this.hitStopRemainingSec = Math.max(this.hitStopRemainingSec, 0.03);
        this.screenShake = Math.max(this.screenShake, 0.32);
        this.popups.push({
          text: `GOLPE ${target.maxHp - target.hp}/${target.maxHp}`,
          x: screenX,
          y: screenY,
          color: '#f0abfc',
          scale: 1.15,
          life: 0.65,
          maxLife: 0.65,
        });
        vibrate(25);
        this.callbacks.onBossHit?.(target.hp);
        return;
      }

      // Último corte: Boss destruído!
      target.active = false;
      target.mesh.visible = false;
      this.bladeInsideBoss = false;
      this.spawnSplitHalves('boss', origin, cutAngle, target.baseColor, target.innerGlowColor);
      this.spawnSlashFlash(origin, cutAngle + Math.PI * 0.5, 0xfde047);
      this.spawnShards(origin, 0xf0abfc, 28);
      this.score += BOSS_POINTS;
      this.slicedCount += 1;
      this.hitStopRemainingSec = Math.max(this.hitStopRemainingSec, 0.07);
      this.screenShake = 0.85;
      this.popups.push({
        text: `BOSS DESTRUÍDO! +${BOSS_POINTS}`,
        x: screenX,
        y: screenY,
        color: '#fde047',
        scale: 1.38,
        life: 1.3,
        maxLife: 1.3,
      });
      vibrate([35, 25, 45, 25, 55]);
      this.callbacks.onBossBreak?.();
      return;
    }

    target.active = false;
    target.mesh.visible = false;

    const origin = target.mesh.position;
    this.spawnSplitHalves(target.kind, origin, cutAngle, target.baseColor, target.innerGlowColor);
    this.spawnSlashFlash(origin, cutAngle, target.kind === 'bomb' ? 0xff4444 : target.innerGlowColor);
    this.spawnShards(origin, target.baseColor, target.kind === 'gold' ? 16 : 10);

    this.lastPopX = screenX;
    this.lastPopY = screenY;

    if (target.kind === 'bomb') {
      this.combo = 1;
      this.setFeverLevel(0);
      this.lives = Math.max(0, this.lives - 1);
      this.score = Math.max(0, this.score - 150);
      this.screenShake = 1;
      this.popups.push({
        text: 'BOMBA! -150',
        x: screenX,
        y: screenY,
        color: '#f87171',
        scale: 1.15,
        life: 0.95,
        maxLife: 0.95,
      });
      vibrate([60, 30, 60]);
      this.callbacks.onBomb();

      if (this.lives <= 0) {
        this.finishRound();
      }
      return;
    }

    if (target.kind === 'ice') {
      this.slowMoRemainingSec = 4.0;
      this.score += 150;
      this.slicedCount += 1;
      this.hitStopRemainingSec = Math.max(this.hitStopRemainingSec, 0.035);
      this.popups.push({
        text: 'CÂMARA LENTA! +150',
        x: screenX,
        y: screenY,
        color: '#7dd3fc',
        scale: 1.24,
        life: 1.15,
        maxLife: 1.15,
      });
      vibrate([20, 15, 25]);
      this.callbacks.onIceSlowMo?.();
      return;
    }

    if (target.kind === 'heart') {
      this.lives = Math.min(INITIAL_LIVES, this.lives + 1);
      this.score += 120;
      this.slicedCount += 1;
      this.popups.push({
        text: '+1 VIDA!',
        x: screenX,
        y: screenY,
        color: '#fb7185',
        scale: 1.25,
        life: 1.05,
        maxLife: 1.05,
      });
      vibrate([18, 16, 24]);
      this.callbacks.onHeartHeal?.();
      return;
    }

    if (nowMs - this.lastSliceTimeMs <= 1800) {
      this.combo = Math.min(8, this.combo + 1);
    } else {
      this.combo = 1;
    }
    this.lastSliceTimeMs = nowMs;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.slicedCount += 1;

    const nextFever: FeverLevel = this.combo >= 6 ? 2 : this.combo >= 4 ? 1 : 0;
    this.setFeverLevel(nextFever);

    const basePts = POINTS_BY_KIND[target.kind] ?? 100;
    const points = basePts * this.combo;
    this.score += points;

    this.popups.push({
      text: this.combo > 1 ? `+${points} (×${this.combo})` : `+${points}`,
      x: screenX,
      y: screenY,
      color:
        target.kind === 'gold'
          ? '#fde047'
          : this.combo >= 6
            ? '#ff79c6'
            : target.kind === 'crystal'
              ? '#7ef2ff'
              : '#3ee2a8',
      scale: target.kind === 'gold' ? 1.2 : target.kind === 'crystal' ? 1.08 : 1,
      life: 0.85,
      maxLife: 0.85,
    });

    if (target.kind === 'gold') {
      this.hitStopRemainingSec = Math.max(this.hitStopRemainingSec, 0.04);
      vibrate([22, 16, 30]);
    } else {
      vibrate(20);
    }

    this.callbacks.onSlice(target.kind, points, this.combo, this.strokeSliceCount);
  }

  private spawnSplitHalves(
    kind: TargetKind,
    origin: THREE.Vector3,
    cutAngle: number,
    baseColor: number,
    glowColor: number,
  ): void {
    const perpX = -Math.sin(cutAngle);
    const perpY = Math.cos(cutAngle);
    const geos = this.halfGeos[kind];

    for (const side of [1, -1] as const) {
      const half = this.acquireHalf();
      if (!half) return;
      // Plano de corte local y = 0 alinhado com a direção da lâmina (rotação em Z)
      half.shell.geometry = side === 1 ? geos.top : geos.bottom;
      half.cap.geometry = geos.cap;
      half.group.position.copy(origin);
      half.group.rotation.set(0, 0, cutAngle);
      half.shellMat.color.setHex(baseColor);
      half.shellMat.emissive.setHex(baseColor);
      half.shellMat.opacity = 1;
      half.capMat.color.setHex(glowColor);
      half.capMat.opacity = 1;
      half.velocity.set(perpX * side * 2.6, perpY * side * 1.4 + 2.2, (Math.random() - 0.5) * 1.1);
      half.rotSpeed.set((Math.random() - 0.5) * 6, (Math.random() - 0.5) * 5, side * 5.2);
      half.life = 0.65;
      half.maxLife = 0.65;
      half.active = true;
      half.group.visible = true;
    }
  }

  private acquireHalf(): PooledHalf | null {
    for (let i = 0; i < this.halfPool.length; i++) {
      if (!this.halfPool[i].active) return this.halfPool[i];
    }
    return null;
  }

  private spawnSlashFlash(origin: THREE.Vector3, cutAngle: number, colorHex: number): void {
    for (let i = 0; i < this.flashPool.length; i++) {
      const f = this.flashPool[i];
      if (!f.active) {
        f.mesh.position.set(origin.x, origin.y, origin.z + 0.35);
        f.mesh.rotation.set(0, 0, cutAngle);
        f.mesh.scale.set(1, 1, 1);
        f.material.color.setHex(colorHex);
        f.material.opacity = 1;
        f.life = 0.11;
        f.maxLife = 0.11;
        f.active = true;
        f.mesh.visible = true;
        return;
      }
    }
  }

  private spawnShards(origin: THREE.Vector3, colorHex: number, count: number): void {
    this._shardColorTmp.setHex(colorHex);
    for (let i = 0; i < count; i++) {
      const idx = this.shardCursor;
      this.shardCursor = (this.shardCursor + 1) % MAX_SHARDS;
      const s = this.shardStates[idx];
      s.pos.copy(origin);
      s.vel.set(
        (Math.random() - 0.5) * 5.8,
        Math.random() * 4.4 + 0.6,
        (Math.random() - 0.5) * 3.8,
      );
      s.rot.set(Math.random() * Math.PI, Math.random() * Math.PI, 0);
      s.rotVel.set(6 + Math.random() * 4, 5 + Math.random() * 5, 0);
      s.maxLife = 0.5 + Math.random() * 0.25;
      s.life = s.maxLife;
      s.active = true;
      this.shardInstanced.setColorAt(idx, this._shardColorTmp);
    }
    if (this.shardInstanced.instanceColor) {
      this.shardInstanced.instanceColor.needsUpdate = true;
    }
  }

  private setFeverLevel(level: FeverLevel): void {
    if (this.feverLevel !== level) {
      this.feverLevel = level;
      this.callbacks.onFeverChange(level);
    }
  }

  private updateCameraShake(dt: number): void {
    if (this.screenShake > 0) {
      this.screenShake = Math.max(0, this.screenShake - dt * 3.5);
      this.camera.position.x = (Math.random() - 0.5) * 0.24 * this.screenShake;
      this.camera.position.y = 0.35 + (Math.random() - 0.5) * 0.24 * this.screenShake;
    } else {
      this.camera.position.x = 0;
      this.camera.position.y = 0.35;
    }
  }

  private finishRound(): void {
    if (this.gameOver) return;
    this.gameOver = true;
    this.setFeverLevel(0);
    if (this.score > this.bestScore) {
      this.bestScore = this.score;
      try {
        window.localStorage.setItem(BEST_SCORE_STORAGE_KEY, String(this.bestScore));
      } catch {
        // Ignorar
      }
    }
    this.callbacks.onGameOver(this.getStats());
  }

  private syncCanvasSize(): void {
    const rect = this.overlayCanvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (this.overlayCanvas.width !== w || this.overlayCanvas.height !== h) {
      this.overlayCanvas.width = w;
      this.overlayCanvas.height = h;
    }
  }

  private clearOverlay(): void {
    this.syncCanvasSize();
    this.ctx.clearRect(0, 0, this.overlayCanvas.width, this.overlayCanvas.height);
  }

  private drawPopups(dt: number): void {
    this.syncCanvasSize();
    const ctx = this.ctx;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const width = this.overlayCanvas.width / dpr;
    const height = this.overlayCanvas.height / dpr;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    ctx.textAlign = 'center';

    // Desenhar barra de vida diretamente sobre o Alvo Gigante (Boss) quando ativo
    for (let i = 0; i < this.targetPool.length; i++) {
      const t = this.targetPool[i];
      if (!t.active || t.kind !== 'boss') continue;
      this._projVec.copy(t.mesh.position).project(this.camera);
      const bx = (this._projVec.x + 1) * 0.5 * width;
      const by = (1 - this._projVec.y) * 0.5 * height - 78;
      const barW = 104;
      const barH = 8;
      const ratio = Math.max(0, t.hp / t.maxHp);
      ctx.globalAlpha = 0.95;
      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(10, 14, 22, 0.78)';
      ctx.fillRect(bx - barW / 2 - 2, by - 2, barW + 4, barH + 4);
      ctx.fillStyle = '#e879f9';
      ctx.fillRect(bx - barW / 2, by, barW * ratio, barH);
    }

    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i];
      p.life -= dt;
      p.y -= dt * 0.085;
      if (p.life <= 0) {
        this.popups.splice(i, 1);
        continue;
      }
      const alpha = Math.min(1, p.life / (p.maxLife * 0.45));
      const fontSize = Math.round(21 * p.scale);
      ctx.font = `700 ${fontSize}px "Space Grotesk", system-ui, sans-serif`;
      ctx.globalAlpha = alpha;
      ctx.shadowColor = p.color;
      ctx.shadowBlur = 12;
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x * width, p.y * height);
    }

    ctx.restore();
  }

  private resetPools(): void {
    for (let i = 0; i < this.targetPool.length; i++) {
      this.targetPool[i].active = false;
      this.targetPool[i].mesh.visible = false;
    }
    for (let i = 0; i < this.halfPool.length; i++) {
      this.halfPool[i].active = false;
      this.halfPool[i].group.visible = false;
    }
    for (let i = 0; i < this.flashPool.length; i++) {
      this.flashPool[i].active = false;
      this.flashPool[i].mesh.visible = false;
    }
    for (let i = 0; i < MAX_SHARDS; i++) {
      this.shardStates[i].active = false;
      this.shardInstanced.setMatrixAt(i, this._zeroMat4);
    }
    this.shardInstanced.instanceMatrix.needsUpdate = true;
  }

  public dispose(): void {
    this.resetPools();
    for (const m of this.targetMaterials) m.dispose();
    for (const h of this.halfPool) {
      h.shellMat.dispose();
      h.capMat.dispose();
    }
    for (const f of this.flashPool) f.material.dispose();
    this.shardMaterial.dispose();
    this.ribbonMat.dispose();
    this.ribbonGeo.dispose();
    this.tipGlowMat.dispose();
    this.tipGlowGeo.dispose();
    this.orbGeo.dispose();
    this.crystalGeo.dispose();
    this.goldGeo.dispose();
    this.bombGeo.dispose();
    this.spikeGeo.dispose();
    this.iceRingGeo.dispose();
    this.heartGeo.dispose();
    this.bossGeo.dispose();
    this.bossRingGeo.dispose();
    const disposedHalves = new Set<SplitHalves>();
    for (const halves of Object.values(this.halfGeos)) {
      if (disposedHalves.has(halves)) continue; // cristal e gelo partilham as mesmas metades
      disposedHalves.add(halves);
      halves.top.dispose();
      halves.bottom.dispose();
      halves.cap.dispose();
    }
    this.flashGeo.dispose();
    this.shardGeo.dispose();
    this.scene.remove(this.group);
  }
}
