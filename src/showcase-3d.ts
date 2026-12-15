import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export interface ShowcaseItemMeta {
  index: number;
  code: string;
  shortLabel: string;
  title: string;
  subtitle: string;
  accentHex: string;
}

export const SHOWCASE_ITEMS: readonly ShowcaseItemMeta[] = [
  {
    index: 0,
    code: '01',
    shortLabel: 'Armilar',
    title: 'Giroscópio Armilar',
    subtitle: 'Latão escovado, titânio e núcleo orbital',
    accentHex: '#f0b35e',
  },
  {
    index: 1,
    code: '02',
    shortLabel: 'Cristal',
    title: 'Cristal Prismático',
    subtitle: 'Vidro refrativo, malha facetada e halo ciano',
    accentHex: '#57d7e8',
  },
  {
    index: 2,
    code: '03',
    shortLabel: 'Toroidal',
    title: 'Escultura Toroidal',
    subtitle: 'Nó geométrico em cobre anodizado e grafite',
    accentHex: '#e8795f',
  },
] as const;

interface ExplodePart {
  object: THREE.Object3D;
  restPos: THREE.Vector3;
  explodePos: THREE.Vector3;
}

interface ShowcaseEntry {
  meta: ShowcaseItemMeta;
  root: THREE.Group;
  innerSpinGroup: THREE.Group | null;
  secondarySpinGroup: THREE.Group | null;
  explodeParts: ExplodePart[];
  targetRotX: number;
  targetRotY: number;
  currentRotX: number;
  currentRotY: number;
  currentX: number;
  targetX: number;
  currentScale: number;
  targetScale: number;
}

/**
 * Cria uma textura procedural de metal escovado usada para roughness/bump maps.
 */
function createBrushedTexture(seed = 1): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, size, size);

    let s = seed * 9301 + 49297;
    const rand = () => {
      s = (s * 9301 + 49297) % 233280;
      return s / 233280;
    };

    for (let y = 0; y < size; y++) {
      const shade = Math.floor(108 + rand() * 54);
      ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
      ctx.fillRect(0, y, size, 1);

      // Riscos subtis de maquinação
      if (rand() > 0.72) {
        const len = 30 + rand() * 140;
        const x = rand() * size;
        const alpha = 0.08 + rand() * 0.14;
        ctx.fillStyle = `rgba(255,255,255,${alpha})`;
        ctx.fillRect(x, y, len, 1);
      }
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(3, 3);
  return texture;
}

/**
 * Cria uma textura de sombra de contacto suave para projetar sob o objeto flutuante.
 */
function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      size * 0.04,
      size / 2,
      size / 2,
      size * 0.48,
    );
    grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
    grad.addColorStop(0.45, 'rgba(0, 0, 0, 0.34)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }

  return new THREE.CanvasTexture(canvas);
}

export class Showcase3D {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly pmremGenerator: THREE.PMREMGenerator;
  private readonly environmentRT: THREE.WebGLRenderTarget;
  private readonly resizeObserver: ResizeObserver;

  private readonly entries: ShowcaseEntry[] = [];
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly underGlowLight: THREE.PointLight;
  private readonly stageRingMaterial: THREE.MeshBasicMaterial;
  private readonly stageOuterRingMaterial: THREE.MeshBasicMaterial;
  private readonly dustPoints: THREE.Points;
  private readonly dustMaterial: THREE.PointsMaterial;
  private readonly targetAccentColor = new THREE.Color(SHOWCASE_ITEMS[0].accentHex);
  private readonly currentAccentColor = new THREE.Color(SHOWCASE_ITEMS[0].accentHex);
  private readonly hemiBaseColor = new THREE.Color(0xd8e6ff);
  private readonly hemiFeverGold = new THREE.Color(0xffe09c);
  private readonly hemiFeverMagenta = new THREE.Color(0xffb2da);
  private readonly targetHemiColor = new THREE.Color(0xd8e6ff);
  private readonly targetDustColor = new THREE.Color(0xdbe6ff);
  private crystalTransmissionMat: THREE.MeshPhysicalMaterial | null = null;
  private showcaseVisible = true;
  private targetFeverLevel = 0;
  private currentFeverLevel = 0;

  private activeIndex = 0;
  private elapsed = 0;
  private lastUserInteractionAt = -10;
  private isUserInteracting = false;

  private targetZoomZ = 6.2;
  private currentZoomZ = 6.2;
  private targetExplode = 0;
  private currentExplode = 0;

  // Área livre entre a interface de cima e de baixo (px): o objeto é centrado e
  // enquadrado nesta faixa para nunca ficar por baixo dos painéis.
  private safeTopPx = 0;
  private safeBottomPx = 0;
  private viewportW = 1;
  private viewportH = 1;
  private currentFit = 1;
  private currentShiftPx = 0;
  /** Raio aproximado de cada objeto em repouso (unidades do mundo). */
  private readonly entryRadius: number[] = [];

  // Modo Desafio: levar o marcador luminoso do objeto até à mira
  private challengeTarget: { x: number; y: number } | null = null;
  private readonly challengeTargetDir = new THREE.Vector3(0, 0, 1);
  private readonly challengeGroup: THREE.Group;
  private readonly challengeBeacon: THREE.Group;
  private readonly challengeBeaconMat: THREE.MeshBasicMaterial;
  private readonly challengeReticle: THREE.Group;
  private readonly challengeReticleMat: THREE.MeshBasicMaterial;
  private readonly challengeLockFill: THREE.Mesh;
  private readonly challengeLockMat: THREE.MeshBasicMaterial;
  private readonly challengeGuideGeo: THREE.BufferGeometry;
  private readonly challengeGuidePositions = new Float32Array(6);
  private challengeSuccessPulse = 0;
  private readonly _euler = new THREE.Euler();
  private readonly _dirA = new THREE.Vector3();
  private readonly _dirB = new THREE.Vector3();
  private static readonly CHALLENGE_MARKER_RADIUS = 1.5;
  private static readonly CHALLENGE_COLOR = 0x3ee2a8;

  private static readonly DEFAULT_ZOOM_Z = 6.2;
  private static readonly ROTATION_SENSITIVITY_X = 5.4;
  private static readonly ROTATION_SENSITIVITY_Y = 6.2;
  private static readonly MAX_TILT_X = 1.32;
  private static readonly OFFSCREEN_OFFSET_X = 5.4;
  private static readonly MIN_ZOOM_Z = 3.7;
  private static readonly MAX_ZOOM_Z = 9.2;

  constructor(container: HTMLElement) {
    this.container = container;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x090c13, 0.055);

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);

    this.camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 60);
    this.camera.position.set(0, 0.35, 6.2);
    this.camera.lookAt(0, -0.05, 0);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    // Limitar devicePixelRatio a 1.5 para manter nitidez e poupar GPU no telemóvel
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    container.appendChild(this.renderer.domElement);

    // Iluminação IBL procedural para reflexos metálicos realistas
    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.environmentRT = this.pmremGenerator.fromScene(roomEnv, 0.04);
    roomEnv.dispose();
    this.scene.environment = this.environmentRT.texture;

    // Sistema de luzes de estúdio
    this.hemiLight = new THREE.HemisphereLight(0xd8e6ff, 0x10131d, 0.85);
    this.scene.add(this.hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff4e6, 2.4);
    keyLight.position.set(4.5, 6, 5.5);
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x88b4ff, 0.85);
    fillLight.position.set(-5.5, 2.5, 2.8);
    this.scene.add(fillLight);

    this.rimLight = new THREE.DirectionalLight(this.currentAccentColor, 2.8);
    this.rimLight.position.set(-3.2, 3.8, -5.2);
    this.scene.add(this.rimLight);

    this.underGlowLight = new THREE.PointLight(this.currentAccentColor, 6.5, 7, 2);
    this.underGlowLight.position.set(0, -1.65, 0.4);
    this.scene.add(this.underGlowLight);

    // Palco circular minimalista
    const stageGroup = new THREE.Group();
    stageGroup.position.y = -1.78;
    this.scene.add(stageGroup);

    const plinthGeo = new THREE.CylinderGeometry(2.05, 2.25, 0.14, 72);
    const plinthMat = new THREE.MeshStandardMaterial({
      color: 0x0e131d,
      metalness: 0.65,
      roughness: 0.48,
    });
    const plinthMesh = new THREE.Mesh(plinthGeo, plinthMat);
    plinthMesh.position.y = -0.09;
    stageGroup.add(plinthMesh);

    const ringGeo = new THREE.RingGeometry(1.58, 1.615, 96);
    ringGeo.rotateX(-Math.PI / 2);
    this.stageRingMaterial = new THREE.MeshBasicMaterial({
      color: this.currentAccentColor,
      transparent: true,
      opacity: 0.62,
      side: THREE.DoubleSide,
    });
    const innerRing = new THREE.Mesh(ringGeo, this.stageRingMaterial);
    innerRing.position.y = 0.005;
    stageGroup.add(innerRing);

    const outerRingGeo = new THREE.RingGeometry(2.02, 2.04, 96);
    outerRingGeo.rotateX(-Math.PI / 2);
    this.stageOuterRingMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.11,
      side: THREE.DoubleSide,
    });
    const outerRing = new THREE.Mesh(outerRingGeo, this.stageOuterRingMaterial);
    outerRing.position.y = 0.002;
    stageGroup.add(outerRing);

    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(3.4, 3.4),
      new THREE.MeshBasicMaterial({
        map: createContactShadowTexture(),
        transparent: true,
        depthWrite: false,
        opacity: 0.8,
      }),
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = 0.01;
    stageGroup.add(shadowPlane);

    // Partículas subtis em suspensão
    this.dustPoints = this.createAmbientDust();
    this.dustMaterial = this.dustPoints.material as THREE.PointsMaterial;
    this.scene.add(this.dustPoints);

    // Indicadores do Modo Desafio: marcador preso ao objeto, mira alvo e linha-guia.
    // Desenhados por cima de tudo (depthTest off) para nunca ficarem escondidos.
    const overlayMat = (color: number, opacity: number): THREE.MeshBasicMaterial =>
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        depthTest: false,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      });

    this.challengeGroup = new THREE.Group();
    this.challengeGroup.visible = false;

    this.challengeBeaconMat = overlayMat(0xe0fbff, 1);
    const beaconGlowMat = overlayMat(0x7ef2ff, 0.28);
    this.challengeBeacon = new THREE.Group();
    this.challengeBeacon.add(
      new THREE.Mesh(new THREE.SphereGeometry(0.07, 16, 12), this.challengeBeaconMat),
      new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 12), beaconGlowMat),
    );

    this.challengeReticleMat = overlayMat(Showcase3D.CHALLENGE_COLOR, 0.9);
    this.challengeLockMat = overlayMat(Showcase3D.CHALLENGE_COLOR, 0.5);
    this.challengeReticle = new THREE.Group();
    this.challengeReticle.add(new THREE.Mesh(new THREE.RingGeometry(0.2, 0.222, 48), this.challengeReticleMat));
    const tickGeo = new THREE.PlaneGeometry(0.09, 0.014);
    for (let i = 0; i < 4; i++) {
      const tick = new THREE.Mesh(tickGeo, this.challengeReticleMat);
      const angle = (i / 4) * Math.PI * 2;
      tick.position.set(Math.cos(angle) * 0.29, Math.sin(angle) * 0.29, 0);
      tick.rotation.z = angle;
      this.challengeReticle.add(tick);
    }
    this.challengeLockFill = new THREE.Mesh(new THREE.CircleGeometry(0.19, 40), this.challengeLockMat);
    this.challengeLockFill.scale.setScalar(0.001);
    this.challengeReticle.add(this.challengeLockFill);

    this.challengeGuideGeo = new THREE.BufferGeometry();
    this.challengeGuideGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.challengeGuidePositions, 3),
    );
    const guide = new THREE.LineSegments(
      this.challengeGuideGeo,
      new THREE.LineBasicMaterial({
        color: Showcase3D.CHALLENGE_COLOR,
        transparent: true,
        opacity: 0.35,
        depthTest: false,
        depthWrite: false,
      }),
    );
    guide.frustumCulled = false;

    this.challengeGroup.add(guide, this.challengeReticle, this.challengeBeacon);
    this.challengeGroup.traverse((obj) => {
      obj.renderOrder = 20;
    });
    this.scene.add(this.challengeGroup);

    // Construir os 3 objetos 3D distintos
    const brushedMap = createBrushedTexture(3);
    const armillary = this.buildArmillarySphere(brushedMap);
    const crystal = this.buildPrismaticCrystal();
    const toroidal = this.buildToroidalSculpture(brushedMap);

    const builds = [armillary, crystal, toroidal];
    for (let i = 0; i < SHOWCASE_ITEMS.length; i++) {
      const meta = SHOWCASE_ITEMS[i];
      const built = builds[i];
      const isInitial = i === 0;

      built.root.position.set(isInitial ? 0 : Showcase3D.OFFSCREEN_OFFSET_X, 0.08, 0);
      built.root.scale.setScalar(isInitial ? 1 : 0.72);
      built.root.visible = isInitial;
      this.scene.add(built.root);

      const explodeParts: ExplodePart[] = [];
      built.root.children.forEach((child, idx) => {
        const angle = (idx / Math.max(1, built.root.children.length)) * Math.PI * 2;
        const dir = new THREE.Vector3(
          Math.cos(angle) * 0.55,
          ((idx % 3) - 1) * 0.35,
          Math.sin(angle) * 0.55,
        );
        explodeParts.push({
          object: child,
          restPos: child.position.clone(),
          explodePos: child.position.clone().add(dir),
        });
      });

      this.entries.push({
        meta,
        root: built.root,
        innerSpinGroup: built.innerSpinGroup,
        secondarySpinGroup: built.secondarySpinGroup,
        explodeParts,
        targetRotX: 0.24,
        targetRotY: 0.45,
        currentRotX: 0.24,
        currentRotY: 0.45,
        currentX: isInitial ? 0 : Showcase3D.OFFSCREEN_OFFSET_X,
        targetX: isInitial ? 0 : Showcase3D.OFFSCREEN_OFFSET_X,
        currentScale: isInitial ? 1 : 0.72,
        targetScale: isInitial ? 1 : 0.72,
      });
    }

    // Medir o raio de cada objeto (em repouso) a partir do seu centro de rotação, para o
    // enquadramento automático. Independente da rotação, ao contrário de uma bounding box.
    const rootPos = new THREE.Vector3();
    const partCenter = new THREE.Vector3();
    const partScale = new THREE.Vector3();
    for (const entry of this.entries) {
      entry.root.updateMatrixWorld(true);
      entry.root.getWorldPosition(rootPos);
      let radius = 0;
      entry.root.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
        const sphere = mesh.geometry.boundingSphere;
        if (!sphere) return;
        partCenter.copy(sphere.center).applyMatrix4(mesh.matrixWorld);
        mesh.getWorldScale(partScale);
        const maxScale = Math.max(partScale.x, partScale.y, partScale.z);
        radius = Math.max(radius, partCenter.distanceTo(rootPos) + sphere.radius * maxScale);
      });
      this.entryRadius.push(radius > 0 ? radius : 1.4);
    }

    this.viewportW = width;
    this.viewportH = height;
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);
  }

  /**
   * Indica quantos píxeis a interface ocupa em cima e em baixo. O objeto passa a ser
   * centrado na faixa livre e a câmara afasta-se o necessário para ele caber.
   */
  public setSafeArea(topPx: number, bottomPx: number): void {
    this.safeTopPx = Math.max(0, topPx);
    this.safeBottomPx = Math.max(0, bottomPx);
  }

  /** Calcula afastamento da câmara (fator) e deslocamento vertical (px) para a faixa livre. */
  private computeFraming(): { fit: number; shiftPx: number } {
    const h = this.viewportH;
    // Limites para ecrãs muito baixos: nunca deixar a faixa encolher demasiado
    const top = Math.min(this.safeTopPx, h * 0.42);
    const bottom = Math.min(this.safeBottomPx, h * 0.32);
    const bandFrac = Math.max(0.3, (h - top - bottom) / h);

    // Raio do objeto + flutuação + folga (e o marcador do Desafio, que fica a 1.5)
    // (+ afastamento das peças na vista explodida, que se afastam até ~0.65)
    let radius = (this.entryRadius[this.activeIndex] ?? 1.4) + 0.15 + this.currentExplode * 0.65;
    if (this.challengeTarget) {
      // marcador + tamanho da mira (~0.3) + folga
      radius = Math.max(radius, Showcase3D.CHALLENGE_MARKER_RADIUS + 0.45);
    }
    const halfTan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5));
    const aspect = this.viewportW / this.viewportH;
    // Tem de caber na altura livre e também na largura (ecrãs estreitos / telemóvel)
    const neededDistance = Math.max(
      radius / (halfTan * bandFrac),
      radius / (halfTan * aspect * 0.92),
    );

    return {
      fit: Math.max(1, neededDistance / Showcase3D.DEFAULT_ZOOM_Z),
      shiftPx: (top - bottom) * 0.5,
    };
  }

  private applyFraming(slideLerpAlpha: number): void {
    if (this.showcaseVisible) {
      const { fit, shiftPx } = this.computeFraming();
      this.currentFit = THREE.MathUtils.lerp(this.currentFit, fit, slideLerpAlpha);
      this.currentShiftPx = THREE.MathUtils.lerp(this.currentShiftPx, shiftPx, slideLerpAlpha);
    } else {
      // Modo Jogo: câmara "pura" (a colisão da lâmina assume uma projeção sem desvio)
      this.currentFit = 1;
      this.currentShiftPx = 0;
    }

    this.camera.position.z = this.currentZoomZ * this.currentFit;

    const hasOffset = this.camera.view !== null && this.camera.view.enabled;
    if (Math.abs(this.currentShiftPx) > 0.5) {
      // Deslocar a imagem para baixo (lens shift) sem mudar a perspetiva
      this.camera.setViewOffset(
        this.viewportW,
        this.viewportH,
        0,
        -this.currentShiftPx,
        this.viewportW,
        this.viewportH,
      );
    } else if (hasOffset) {
      this.camera.clearViewOffset();
    }
  }

  private createAmbientDust(): THREE.Points {
    const count = 90;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const radius = 2.6 + Math.random() * 5.2;
      const angle = Math.random() * Math.PI * 2;
      positions[i * 3] = Math.cos(angle) * radius;
      positions[i * 3 + 1] = (Math.random() - 0.38) * 4.8;
      positions[i * 3 + 2] = Math.sin(angle) * radius - 1.5;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    const material = new THREE.PointsMaterial({
      color: 0xdbe6ff,
      size: 0.032,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
    });

    return new THREE.Points(geometry, material);
  }

  /**
   * Objeto 1: Giroscópio Armilar — anéis metálicos concêntricos, esferas orbitais e núcleo facetado.
   */
  private buildArmillarySphere(brushedMap: THREE.CanvasTexture): {
    root: THREE.Group;
    innerSpinGroup: THREE.Group;
    secondarySpinGroup: THREE.Group;
  } {
    const root = new THREE.Group();

    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xe6b46b,
      metalness: 0.92,
      roughness: 0.24,
      roughnessMap: brushedMap,
      bumpMap: brushedMap,
      bumpScale: 0.012,
    });

    const titaniumMat = new THREE.MeshStandardMaterial({
      color: 0x9aa4b2,
      metalness: 0.9,
      roughness: 0.28,
      roughnessMap: brushedMap,
    });

    const obsidianMat = new THREE.MeshStandardMaterial({
      color: 0x1a1f29,
      metalness: 0.5,
      roughness: 0.35,
    });

    const glowMat = new THREE.MeshStandardMaterial({
      color: 0xffd28a,
      emissive: 0xf09c38,
      emissiveIntensity: 1.9,
      roughness: 0.2,
    });

    // Anel equatorial externo
    const outerRing = new THREE.Mesh(new THREE.TorusGeometry(1.32, 0.055, 24, 96), brassMat);
    outerRing.rotation.x = Math.PI / 2;
    root.add(outerRing);

    // 4 marcadores cardinais no anel externo
    const markerGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.14, 16);
    for (let i = 0; i < 4; i++) {
      const angle = (i * Math.PI) / 2;
      const marker = new THREE.Mesh(markerGeo, titaniumMat);
      marker.position.set(Math.cos(angle) * 1.32, 0, Math.sin(angle) * 1.32);
      marker.rotation.z = Math.PI / 2;
      marker.rotation.y = -angle;
      root.add(marker);
    }

    // Segundo anel meridiano
    const middleGroup = new THREE.Group();
    const midRing = new THREE.Mesh(new THREE.TorusGeometry(1.06, 0.048, 22, 84), titaniumMat);
    middleGroup.add(midRing);

    const thinAccentRing = new THREE.Mesh(
      new THREE.TorusGeometry(1.135, 0.012, 12, 96),
      glowMat,
    );
    middleGroup.add(thinAccentRing);

    // Esferas orbitais
    const beadGeo = new THREE.SphereGeometry(0.068, 20, 20);
    const beadA = new THREE.Mesh(beadGeo, brassMat);
    beadA.position.set(1.06, 0, 0);
    const beadB = new THREE.Mesh(beadGeo, brassMat);
    beadB.position.set(-1.06, 0, 0);
    middleGroup.add(beadA, beadB);
    root.add(middleGroup);

    // Terceiro anel interno + núcleo
    const innerGroup = new THREE.Group();
    const innerRing = new THREE.Mesh(new THREE.TorusGeometry(0.78, 0.04, 20, 72), brassMat);
    innerRing.rotation.y = Math.PI / 2;
    innerRing.rotation.x = Math.PI / 5;
    innerGroup.add(innerRing);

    const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.42, 0), obsidianMat);
    innerGroup.add(core);

    const coreCage = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(0.46, 0)),
      new THREE.LineBasicMaterial({ color: 0xf4bd6e, transparent: true, opacity: 0.72 }),
    );
    innerGroup.add(coreCage);

    const heart = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), glowMat);
    innerGroup.add(heart);

    // Eixo vertical fino atravessando o conjunto
    const spindle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 2.75, 16), titaniumMat);
    spindle.rotation.z = Math.PI / 8;
    root.add(spindle);

    root.add(innerGroup);
    return { root, innerSpinGroup: innerGroup, secondarySpinGroup: middleGroup };
  }

  /**
   * Objeto 2: Cristal Prismático — envoltório refrativo facetado com núcleo luminoso e halos.
   */
  private buildPrismaticCrystal(): {
    root: THREE.Group;
    innerSpinGroup: THREE.Group;
    secondarySpinGroup: THREE.Group;
  } {
    const root = new THREE.Group();

    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xaef1ff,
      metalness: 0.05,
      roughness: 0.08,
      transmission: 0.78,
      ior: 1.55,
      thickness: 1.35,
      iridescence: 0.75,
      iridescenceIOR: 1.4,
      clearcoat: 1,
      clearcoatRoughness: 0.06,
      flatShading: true,
    });
    this.crystalTransmissionMat = glassMat;

    const coreMat = new THREE.MeshStandardMaterial({
      color: 0x7ef2ff,
      emissive: 0x16b7d4,
      emissiveIntensity: 2.2,
      roughness: 0.15,
      metalness: 0.2,
      flatShading: true,
    });

    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xd0e2ee,
      metalness: 0.96,
      roughness: 0.14,
    });

    // Corpo principal facetado alongado
    const outerCrystalGeo = new THREE.OctahedronGeometry(1.06, 0);
    outerCrystalGeo.scale(0.86, 1.34, 0.86);
    const outerCrystal = new THREE.Mesh(outerCrystalGeo, glassMat);
    root.add(outerCrystal);

    // Arestas luminosas
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(outerCrystalGeo),
      new THREE.LineBasicMaterial({ color: 0x9cf4ff, transparent: true, opacity: 0.78 }),
    );
    root.add(edges);

    // Núcleo cristalino interno
    const innerGroup = new THREE.Group();
    const innerCoreGeo = new THREE.IcosahedronGeometry(0.42, 0);
    innerCoreGeo.scale(0.9, 1.28, 0.9);
    const innerCore = new THREE.Mesh(innerCoreGeo, coreMat);
    innerGroup.add(innerCore);

    const innerLattice = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.OctahedronGeometry(0.68, 1)),
      new THREE.LineBasicMaterial({ color: 0x57d7e8, transparent: true, opacity: 0.45 }),
    );
    innerGroup.add(innerLattice);
    root.add(innerGroup);

    // Halos inclinados com pequenos estilhaços orbitais
    const haloGroup = new THREE.Group();
    const haloA = new THREE.Mesh(new THREE.TorusGeometry(1.28, 0.018, 16, 96), chromeMat);
    haloA.rotation.set(Math.PI / 2.4, 0.35, 0);
    haloGroup.add(haloA);

    const haloB = new THREE.Mesh(new THREE.TorusGeometry(1.42, 0.01, 14, 96), coreMat);
    haloB.rotation.set(-Math.PI / 3.1, 0.55, 0.4);
    haloGroup.add(haloB);

    const shardGeo = new THREE.OctahedronGeometry(0.11, 0);
    shardGeo.scale(0.6, 1.5, 0.6);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const shard = new THREE.Mesh(shardGeo, i % 2 === 0 ? glassMat : chromeMat);
      shard.position.set(
        Math.cos(a) * 1.28,
        Math.sin(a * 2) * 0.34,
        Math.sin(a) * 1.28,
      );
      shard.rotation.set(a, a * 0.7, 0.3);
      haloGroup.add(shard);
    }

    root.add(haloGroup);
    return { root, innerSpinGroup: innerGroup, secondarySpinGroup: haloGroup };
  }

  /**
   * Objeto 3: Escultura Toroidal — nó geométrico contínuo em cobre anodizado e anéis satélite.
   */
  private buildToroidalSculpture(brushedMap: THREE.CanvasTexture): {
    root: THREE.Group;
    innerSpinGroup: THREE.Group;
    secondarySpinGroup: THREE.Group;
  } {
    const root = new THREE.Group();

    const copperMat = new THREE.MeshPhysicalMaterial({
      color: 0xe37c62,
      metalness: 0.88,
      roughness: 0.22,
      roughnessMap: brushedMap,
      bumpMap: brushedMap,
      bumpScale: 0.01,
      clearcoat: 0.85,
      clearcoatRoughness: 0.16,
      iridescence: 0.38,
      iridescenceIOR: 1.5,
    });

    const graphiteMat = new THREE.MeshStandardMaterial({
      color: 0x1c202a,
      metalness: 0.82,
      roughness: 0.26,
    });

    const accentMat = new THREE.MeshStandardMaterial({
      color: 0xffa78a,
      emissive: 0xe86445,
      emissiveIntensity: 1.6,
      roughness: 0.25,
    });

    const knotGeo = new THREE.TorusKnotGeometry(0.84, 0.22, 220, 34, 3, 4);
    const knotMesh = new THREE.Mesh(knotGeo, copperMat);
    root.add(knotMesh);

    const pearlGroup = new THREE.Group();
    const pearl = new THREE.Mesh(new THREE.SphereGeometry(0.34, 36, 36), graphiteMat);
    pearlGroup.add(pearl);

    const pearlRing = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.016, 16, 64), accentMat);
    pearlRing.rotation.x = Math.PI / 2.2;
    pearlGroup.add(pearlRing);
    root.add(pearlGroup);

    const satGroup = new THREE.Group();
    const orbitTrack = new THREE.Mesh(new THREE.TorusGeometry(1.44, 0.014, 14, 96), graphiteMat);
    orbitTrack.rotation.x = Math.PI / 2.05;
    satGroup.add(orbitTrack);

    const nodeGeo = new THREE.SphereGeometry(0.06, 18, 18);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const node = new THREE.Mesh(nodeGeo, i === 0 ? accentMat : copperMat);
      node.position.set(Math.cos(a) * 1.44, Math.sin(a) * 0.06, Math.sin(a) * 1.44);
      satGroup.add(node);
    }

    root.add(satGroup);
    return { root, innerSpinGroup: pearlGroup, secondarySpinGroup: satGroup };
  }

  public getScene(): THREE.Scene {
    return this.scene;
  }

  public getCamera(): THREE.PerspectiveCamera {
    return this.camera;
  }

  public setShowcaseVisible(visible: boolean): void {
    this.showcaseVisible = visible;
    for (let i = 0; i < this.entries.length; i++) {
      this.entries[i].root.visible = visible && i === this.activeIndex;
    }
    // Desligar explicitamente o transmission no Modo Jogo para evitar 2 render passes por frame
    if (this.crystalTransmissionMat) {
      this.crystalTransmissionMat.transmission = visible ? 0.78 : 0;
    }
    if (!visible) {
      this.setFeverLevel(0);
    }
  }

  /**
   * Ajusta o ambiente vivo ("Modo Febre"): 0 = normal, 1 = dourado (×4), 2 = magenta/fogo (×6+).
   */
  public setFeverLevel(level: 0 | 1 | 2): void {
    this.targetFeverLevel = level;
    if (level === 0) {
      this.targetAccentColor.set(
        this.showcaseVisible ? this.entries[this.activeIndex].meta.accentHex : '#57d7e8',
      );
      this.targetHemiColor.copy(this.hemiBaseColor);
      this.targetDustColor.setHex(0xdbe6ff);
    } else if (level === 1) {
      this.targetAccentColor.setHex(0xfbbf24);
      this.targetHemiColor.copy(this.hemiFeverGold);
      this.targetDustColor.setHex(0xfde68a);
    } else {
      this.targetAccentColor.setHex(0xff3b9a);
      this.targetHemiColor.copy(this.hemiFeverMagenta);
      this.targetDustColor.setHex(0xff79c6);
    }
  }

  public get currentIndex(): number {
    return this.activeIndex;
  }

  public get currentMeta(): ShowcaseItemMeta {
    return SHOWCASE_ITEMS[this.activeIndex];
  }

  public setUserInteracting(active: boolean): void {
    this.isUserInteracting = active;
    if (active) {
      this.lastUserInteractionAt = this.elapsed;
    }
  }

  /**
   * Atualiza a rotação alvo do objeto ativo usando deltas normalizados da pinça ou do rato.
   */
  public rotateActiveBy(deltaX: number, deltaY: number): void {
    const entry = this.entries[this.activeIndex];
    if (!entry) return;

    entry.targetRotY += deltaX * Showcase3D.ROTATION_SENSITIVITY_Y;
    entry.targetRotX = THREE.MathUtils.clamp(
      entry.targetRotX + deltaY * Showcase3D.ROTATION_SENSITIVITY_X,
      -Showcase3D.MAX_TILT_X,
      Showcase3D.MAX_TILT_X,
    );
    this.lastUserInteractionAt = this.elapsed;
  }

  public resetActiveRotation(): void {
    const entry = this.entries[this.activeIndex];
    if (!entry) return;
    entry.targetRotX = 0.24;
    entry.targetRotY = 0.45;
    this.targetZoomZ = 6.2;
  }

  public get isExploded(): boolean {
    return this.targetExplode > 0.5;
  }

  public setExploded(exploded: boolean): void {
    this.targetExplode = exploded ? 1 : 0;
  }

  public toggleExploded(): boolean {
    this.targetExplode = this.targetExplode > 0.5 ? 0 : 1;
    return this.isExploded;
  }

  public zoomBy(delta: number): void {
    this.targetZoomZ = THREE.MathUtils.clamp(
      this.targetZoomZ + delta,
      Showcase3D.MIN_ZOOM_Z,
      Showcase3D.MAX_ZOOM_Z,
    );
  }

  /**
   * Direção (no espaço do mundo) do marcador do objeto para uma dada rotação.
   * Usa a mesma ordem Euler (XYZ) que o objeto, por isso é sempre coerente com o que se vê.
   * Com |rotX| < π/2 cada direção corresponde a uma única rotação.
   */
  private directionFromRotation(rotX: number, rotY: number, out: THREE.Vector3): THREE.Vector3 {
    this._euler.set(rotX, rotY, 0, 'XYZ');
    return out.set(0, 0, 1).applyEuler(this._euler);
  }

  public setChallengeTarget(rotX: number, rotY: number): void {
    this.challengeTarget = { x: rotX, y: rotY };
    this.directionFromRotation(rotX, rotY, this.challengeTargetDir);
    this.setChallengeLockProgress(0);
  }

  /**
   * Escolhe uma nova mira virada para a câmara e afastada (≥ ~57°) da posição atual,
   * para obrigar a rodar o objeto a sério.
   */
  public spawnChallengeTarget(): void {
    const entry = this.entries[this.activeIndex];
    if (entry) {
      this.directionFromRotation(entry.currentRotX, entry.currentRotY, this._dirA);
    } else {
      this._dirA.set(0, 0, 1);
    }
    let rotX = 0;
    let rotY = 0;
    for (let attempt = 0; attempt < 16; attempt++) {
      rotX = (Math.random() * 2 - 1) * 0.95;
      rotY = (Math.random() * 2 - 1) * 1.15;
      this.directionFromRotation(rotX, rotY, this._dirB);
      if (this._dirA.angleTo(this._dirB) >= 1.0) break;
    }
    this.setChallengeTarget(rotX, rotY);
  }

  public clearChallengeTarget(): void {
    this.challengeTarget = null;
    this.challengeGroup.visible = false;
  }

  /** Ângulo (rad) entre o marcador do objeto ativo e a mira. π quando não há desafio. */
  public getAlignmentAngle(): number {
    const entry = this.entries[this.activeIndex];
    if (!this.challengeTarget || !entry) return Math.PI;
    this.directionFromRotation(entry.currentRotX, entry.currentRotY, this._dirA);
    return this._dirA.angleTo(this.challengeTargetDir);
  }

  /**
   * Devolve progresso de alinhamento [0..1] entre o objeto ativo e o alvo do desafio.
   */
  public getAlignmentProgress(): number {
    if (!this.challengeTarget) return 0;
    return THREE.MathUtils.clamp(1 - this.getAlignmentAngle() / (Math.PI * 0.6), 0, 1);
  }

  /** Enche o disco interior da mira (0..1) enquanto o marcador está "trancado". */
  public setChallengeLockProgress(progress: number): void {
    const p = THREE.MathUtils.clamp(progress, 0, 1);
    this.challengeLockFill.scale.setScalar(Math.max(0.001, p));
    this.challengeLockMat.opacity = 0.25 + p * 0.45;
  }

  /** Pulso visual de sucesso na mira. */
  public pulseChallengeSuccess(): void {
    this.challengeSuccessPulse = 1;
  }

  private updateChallengeVisuals(dt: number): void {
    const entry = this.entries[this.activeIndex];
    if (!this.challengeTarget || !this.showcaseVisible || !entry) {
      this.challengeGroup.visible = false;
      return;
    }
    this.challengeGroup.visible = true;

    const radius = Showcase3D.CHALLENGE_MARKER_RADIUS * entry.currentScale;
    const center = entry.root.position;

    // Marcador preso à frente do objeto (segue a rotação real)
    this.directionFromRotation(entry.currentRotX, entry.currentRotY, this._dirA);
    this.challengeBeacon.position.copy(center).addScaledVector(this._dirA, radius);
    // Mais ténue quando está do lado de trás do objeto
    this.challengeBeaconMat.opacity = this._dirA.z >= 0 ? 1 : 0.35;

    // Mira virada para a câmara
    this.challengeSuccessPulse = Math.max(0, this.challengeSuccessPulse - dt * 2.5);
    this.challengeReticle.position.copy(center).addScaledVector(this.challengeTargetDir, radius);
    this.challengeReticle.quaternion.copy(this.camera.quaternion);
    this.challengeReticle.scale.setScalar(
      1 + this.challengeSuccessPulse * 0.8 + Math.sin(this.elapsed * 4) * 0.04,
    );
    this.challengeReticleMat.opacity = 0.9 - this.challengeSuccessPulse * 0.5;

    // Linha-guia entre o marcador e a mira
    const g = this.challengeGuidePositions;
    g[0] = this.challengeBeacon.position.x;
    g[1] = this.challengeBeacon.position.y;
    g[2] = this.challengeBeacon.position.z;
    g[3] = this.challengeReticle.position.x;
    g[4] = this.challengeReticle.position.y;
    g[5] = this.challengeReticle.position.z;
    (this.challengeGuideGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }

  /**
   * Avança ou recua entre os 3 objetos com transição horizontal animada.
   * `swipeDirection = 'right'` move o objeto atual para a direita (entra o anterior pela esquerda).
   * `swipeDirection = 'left'` move o objeto atual para a esquerda (entra o próximo pela direita).
   */
  public switchBySwipe(swipeDirection: 'left' | 'right'): ShowcaseItemMeta {
    const count = this.entries.length;
    const nextIndex =
      swipeDirection === 'left'
        ? (this.activeIndex + 1) % count
        : (this.activeIndex - 1 + count) % count;
    const exitSign = swipeDirection === 'left' ? -1 : 1;
    return this.selectIndex(nextIndex, exitSign);
  }

  public selectIndex(nextIndex: number, explicitExitSign?: 1 | -1): ShowcaseItemMeta {
    const count = this.entries.length;
    const normalized = ((nextIndex % count) + count) % count;
    if (normalized === this.activeIndex) {
      return SHOWCASE_ITEMS[this.activeIndex];
    }

    const exitSign: 1 | -1 = explicitExitSign ?? (normalized > this.activeIndex ? -1 : 1);
    const outgoing = this.entries[this.activeIndex];
    const incoming = this.entries[normalized];

    outgoing.targetX = exitSign * Showcase3D.OFFSCREEN_OFFSET_X;
    outgoing.targetScale = 0.72;

    // Posicionar entrada do lado oposto
    incoming.currentX = -exitSign * Showcase3D.OFFSCREEN_OFFSET_X;
    incoming.targetX = 0;
    incoming.currentScale = 0.74;
    incoming.targetScale = 1;
    incoming.root.position.x = incoming.currentX;
    incoming.root.scale.setScalar(incoming.currentScale);
    incoming.root.visible = true;

    this.activeIndex = normalized;
    this.targetAccentColor.set(incoming.meta.accentHex);

    return incoming.meta;
  }

  public update(dtSeconds: number): void {
    const dt = Math.min(Math.max(dtSeconds, 0.001), 0.05);
    this.elapsed += dt;

    // Fator de interpolação linear independente da taxa de atualização do monitor
    const rotLerpAlpha = 1 - Math.exp(-10.5 * dt);
    const slideLerpAlpha = 1 - Math.exp(-8.2 * dt);
    const colorLerpAlpha = 1 - Math.exp(-5.0 * dt);

    // Zoom suave da câmara
    this.currentZoomZ = THREE.MathUtils.lerp(this.currentZoomZ, this.targetZoomZ, slideLerpAlpha);
    // Zoom do utilizador × enquadramento automático na faixa livre do ecrã
    this.applyFraming(slideLerpAlpha);

    // Vista explodida suave
    this.currentExplode = THREE.MathUtils.lerp(
      this.currentExplode,
      this.targetExplode,
      slideLerpAlpha,
    );

    // Suavização da cor de destaque e do ambiente "Modo Febre"
    this.currentFeverLevel = THREE.MathUtils.lerp(
      this.currentFeverLevel,
      this.targetFeverLevel,
      colorLerpAlpha,
    );
    this.currentAccentColor.lerp(this.targetAccentColor, colorLerpAlpha);
    this.hemiLight.color.lerp(this.targetHemiColor, colorLerpAlpha);
    this.dustMaterial.color.lerp(this.targetDustColor, colorLerpAlpha);
    this.rimLight.color.copy(this.currentAccentColor);
    this.underGlowLight.color.copy(this.currentAccentColor);
    this.stageRingMaterial.color.copy(this.currentAccentColor);
    this.rimLight.intensity = 2.8 + this.currentFeverLevel * 1.1;
    this.underGlowLight.intensity = 6.5 + this.currentFeverLevel * 3.0;
    this.stageRingMaterial.opacity = 0.62 + this.currentFeverLevel * 0.16;

    if (this.showcaseVisible) {
      // Rotação ambiente suave quando o utilizador não está a rodar há mais de 1.4s
      const active = this.entries[this.activeIndex];
      // (desligada no Modo Desafio para o objeto não fugir da mira sozinho)
      if (
        active &&
        !this.challengeTarget &&
        !this.isUserInteracting &&
        this.elapsed - this.lastUserInteractionAt > 1.4
      ) {
        active.targetRotY += 0.28 * dt;
      }

      for (let i = 0; i < this.entries.length; i++) {
        const entry = this.entries[i];

        // Interpolação linear (lerp) para eliminar tremores na rotação e transições
        entry.currentRotX = THREE.MathUtils.lerp(entry.currentRotX, entry.targetRotX, rotLerpAlpha);
        entry.currentRotY = THREE.MathUtils.lerp(entry.currentRotY, entry.targetRotY, rotLerpAlpha);
        entry.currentX = THREE.MathUtils.lerp(entry.currentX, entry.targetX, slideLerpAlpha);
        entry.currentScale = THREE.MathUtils.lerp(
          entry.currentScale,
          entry.targetScale,
          slideLerpAlpha,
        );

        entry.root.rotation.x = entry.currentRotX;
        entry.root.rotation.y = entry.currentRotY;
        entry.root.position.x = entry.currentX;
        entry.root.position.y = 0.08 + Math.sin(this.elapsed * 1.45 + i * 1.7) * 0.075;
        entry.root.scale.setScalar(entry.currentScale);

        // Ocultar objetos já fora do ecrã para poupar GPU
        if (i !== this.activeIndex && Math.abs(entry.currentX) > Showcase3D.OFFSCREEN_OFFSET_X * 0.94) {
          entry.root.visible = false;
        }

        // Aplicar vista explodida nas sub-peças (zero alocações por frame)
        for (const part of entry.explodeParts) {
          part.object.position.lerpVectors(part.restPos, part.explodePos, this.currentExplode);
        }

        // Micro-animações internas distintas por escultura
        if (entry.innerSpinGroup) {
          entry.innerSpinGroup.rotation.y += (0.55 + i * 0.1) * dt;
          entry.innerSpinGroup.rotation.x += 0.24 * dt;
        }
        if (entry.secondarySpinGroup) {
          entry.secondarySpinGroup.rotation.y -= (0.34 - i * 0.05) * dt;
          entry.secondarySpinGroup.rotation.z += 0.12 * dt;
        }
      }
    }

    this.updateChallengeVisuals(dt);

    // Acelerar partículas em suspensão no Modo Febre
    const dustSpeed = 1 + this.currentFeverLevel * 2.4;
    this.dustPoints.rotation.y += 0.03 * dustSpeed * dt;
    this.dustPoints.position.y = Math.sin(this.elapsed * (0.4 + this.currentFeverLevel * 0.8)) * (0.06 + this.currentFeverLevel * 0.12);
    this.dustMaterial.size = 0.032 + this.currentFeverLevel * 0.018;
    this.dustMaterial.opacity = 0.32 + this.currentFeverLevel * 0.24;

    this.renderer.render(this.scene, this.camera);
  }

  private handleResize(): void {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.viewportW = width;
    this.viewportH = height;
    this.camera.aspect = width / height;
    if (this.camera.view !== null && this.camera.view.enabled) {
      // Manter o deslocamento coerente com o novo tamanho (atualiza a projeção)
      this.camera.setViewOffset(width, height, 0, -this.currentShiftPx, width, height);
    } else {
      this.camera.updateProjectionMatrix();
    }
    this.renderer.setSize(width, height);
  }

  public dispose(): void {
    this.resizeObserver.disconnect();
    const disposedTextures = new Set<THREE.Texture>();
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments || obj instanceof THREE.Points) {
        obj.geometry.dispose();
        const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of materials) {
          if (mat instanceof THREE.MeshStandardMaterial) {
            if (mat.roughnessMap) disposedTextures.add(mat.roughnessMap);
            if (mat.bumpMap) disposedTextures.add(mat.bumpMap);
          }
          if (mat instanceof THREE.MeshBasicMaterial && mat.map) {
            disposedTextures.add(mat.map);
          }
          mat.dispose();
        }
      }
    });
    for (const tex of disposedTextures) {
      tex.dispose();
    }
    this.environmentRT.dispose();
    this.pmremGenerator.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
