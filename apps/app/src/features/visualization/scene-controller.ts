import {
  AmbientLight,
  CatmullRomCurve3,
  Color,
  DirectionalLight,
  Group,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Raycaster,
  RingGeometry,
  Scene,
  SphereGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { armPath, DOME_RADIUS, NODE_Y, nodePositions, outerRadius, type Point3 } from "./layout";
import { readToken, STATE_TOKEN } from "./scene-colors";
import type { VisualizationState } from "./types";

export type SceneNode = { id: string; state: VisualizationState };

type NodeEntry = {
  id: string;
  state: VisualizationState;
  mesh: Mesh<SphereGeometry, MeshStandardMaterial>;
  arm: Mesh<TubeGeometry, MeshStandardMaterial>;
  position: Vector3;
};

type Options = {
  container: HTMLElement;
  reducedMotion: boolean;
  onSelect: (id: string) => void;
  /** Chamado a cada quadro com a posição na tela de cada nó, para os rótulos HTML acompanharem. */
  onProject: (id: string, x: number, y: number, visible: boolean) => void;
};

const toVector = (p: Point3) => new Vector3(p.x, p.y, p.z);

/** Arrastar mais que isso (px) é girar a câmera, não clicar num nó. */
const CLICK_TOLERANCE_PX = 5;

/**
 * Cena 3D da visualização (spec 0018): cúpula central, um braço por agente e o nó do agente na ponta, nas cores
 * dos tokens do tema. Imperativa de propósito: o React só entrega a lista de agentes e recebe as posições.
 */
export class AgentsSceneController {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(42, 1, 0.1, 200);
  private readonly controls: OrbitControls;
  private readonly armsGroup = new Group();
  private readonly nodes = new Map<string, NodeEntry>();
  private readonly nodeGeometry = new SphereGeometry(0.36, 32, 16);
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly resizeObserver: ResizeObserver;
  private readonly raycaster = new Raycaster();
  private readonly projected = new Vector3();
  private frame = 0;
  private layoutKey = "";
  private radius = 0;
  private pointerDown: { x: number; y: number } | null = null;
  private readonly startedAt = performance.now();

  constructor(private readonly options: Options) {
    // Lança quando não há WebGL: quem cria mostra o fallback (R17).
    this.renderer = new WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.domElement.setAttribute("aria-hidden", "true");
    this.renderer.domElement.style.display = "block";
    options.container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !options.reducedMotion;
    this.controls.enablePan = false;
    this.controls.minPolarAngle = Math.PI * 0.12;
    this.controls.maxPolarAngle = Math.PI * 0.48;
    this.controls.autoRotate = !options.reducedMotion;
    this.controls.autoRotateSpeed = 0.35;
    this.controls.addEventListener("start", () => {
      this.controls.autoRotate = false;
    });

    this.buildStatic();
    this.scene.add(this.armsGroup);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(options.container);
    this.resize();

    const canvas = this.renderer.domElement;
    canvas.addEventListener("pointerdown", this.handlePointerDown);
    canvas.addEventListener("pointerup", this.handlePointerUp);
    this.loop();
  }

  /** Recria o layout só quando muda o conjunto de agentes; mudança de estado só troca as cores. */
  setNodes(list: readonly SceneNode[]): void {
    const key = list.map((node) => node.id).join("|");
    if (key !== this.layoutKey) {
      this.layoutKey = key;
      this.rebuildNodes(list);
    }
    for (const node of list) {
      const entry = this.nodes.get(node.id);
      if (entry === undefined) continue;
      entry.state = node.state;
      this.paint(entry);
    }
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    const canvas = this.renderer.domElement;
    canvas.removeEventListener("pointerdown", this.handlePointerDown);
    canvas.removeEventListener("pointerup", this.handlePointerUp);
    this.controls.dispose();
    this.clearNodes();
    this.nodeGeometry.dispose();
    for (const item of this.disposables) item.dispose();
    this.renderer.dispose();
    canvas.remove();
  }

  private color(token: string): Color {
    const value = readToken(token);
    return new Color(value === "" ? readToken("foreground") || "white" : value);
  }

  private material(token: string, emissive = 0.2): MeshStandardMaterial {
    const color = this.color(token);
    return new MeshStandardMaterial({ color, emissive: color, emissiveIntensity: emissive, roughness: 0.45, metalness: 0.1 });
  }

  private track<T extends { dispose: () => void }>(item: T): T {
    this.disposables.push(item);
    return item;
  }

  private buildStatic(): void {
    this.scene.add(new AmbientLight(this.color("foreground"), 0.55));
    const key = new DirectionalLight(this.color("foreground"), 1.4);
    key.position.set(4, 8, 6);
    this.scene.add(key);

    // Cúpula (cabeça do polvo) com o "olho" no topo, como no símbolo.
    const domeGeometry = this.track(new SphereGeometry(DOME_RADIUS, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2));
    const dome = new Mesh(domeGeometry, this.track(this.material("primary", 0.25)));
    this.scene.add(dome);
    const eye = new Mesh(this.track(new SphereGeometry(0.32, 24, 12)), this.track(this.material("background", 0)));
    eye.position.set(0, DOME_RADIUS * 0.72, DOME_RADIUS * 0.62);
    this.scene.add(eye);

    // Chão discreto: um anel na cor da borda dá profundidade sem competir com os nós.
    const floor = new Mesh(
      this.track(new RingGeometry(DOME_RADIUS * 1.2, DOME_RADIUS * 1.32, 64)),
      this.track(new MeshStandardMaterial({ color: this.color("border"), transparent: true, opacity: 0.8 })),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0.01;
    this.scene.add(floor);
  }

  private clearNodes(): void {
    for (const entry of this.nodes.values()) {
      entry.mesh.material.dispose();
      entry.arm.geometry.dispose();
      entry.arm.material.dispose();
      this.scene.remove(entry.mesh);
      this.armsGroup.remove(entry.arm);
    }
    this.nodes.clear();
  }

  private rebuildNodes(list: readonly SceneNode[]): void {
    this.clearNodes();
    const positions = nodePositions(list.length);
    list.forEach((node, index) => {
      const point = positions[index];
      if (point === undefined) return;
      const position = toVector(point);
      const curve = new CatmullRomCurve3(armPath(point).map(toVector));
      const arm = new Mesh(new TubeGeometry(curve, 40, 0.075, 8, false), this.material("primary", 0.2));
      const mesh = new Mesh(this.nodeGeometry, this.material(STATE_TOKEN[node.state], 0.35));
      mesh.position.copy(position);
      mesh.userData.agentId = node.id;
      this.armsGroup.add(arm);
      this.scene.add(mesh);
      this.nodes.set(node.id, { id: node.id, state: node.state, mesh, arm, position });
    });
    this.frameCamera(outerRadius(positions));
  }

  private paint(entry: NodeEntry): void {
    const color = this.color(STATE_TOKEN[entry.state]);
    entry.mesh.material.color.copy(color);
    entry.mesh.material.emissive.copy(color);
    // Braço de agente inativo fica apagado; o do agente em execução brilha mais.
    const arm = entry.arm.material;
    arm.transparent = entry.state === "inactive";
    arm.opacity = entry.state === "inactive" ? 0.35 : 1;
    arm.emissiveIntensity = entry.state === "running" ? 0.6 : 0.2;
  }

  /** Distância em que o anel mais externo (com folga para os rótulos) cabe na largura e na altura da tela. */
  private fitDistance(radius: number): number {
    const halfVertical = (this.camera.fov * Math.PI) / 360;
    const halfHorizontal = Math.atan(Math.tan(halfVertical) * this.camera.aspect);
    return Math.max(radius * 2.5 + 3, (radius + 1.6) / Math.tan(halfHorizontal));
  }

  /** Enquadra a cena: na troca de agentes, do ângulo padrão; no resize, mantém o ângulo que o operador escolheu. */
  private frameCamera(radius: number, keepDirection = false): void {
    this.radius = radius;
    const distance = this.fitDistance(radius);
    // Alvo um pouco abaixo dos nós: a cena sobe na tela e o nó da frente não encosta na legenda.
    this.controls.target.set(0, NODE_Y * 1.6, 0);
    const direction = keepDirection
      ? this.camera.position.clone().sub(this.controls.target).normalize()
      : new Vector3(0, 0.62, 0.9).normalize();
    this.camera.position.copy(this.controls.target).addScaledVector(direction, distance);
    this.controls.minDistance = radius * 0.9;
    this.controls.maxDistance = distance * 1.8;
    this.controls.update();
  }

  private resize(): void {
    const { clientWidth, clientHeight } = this.options.container;
    if (clientWidth === 0 || clientHeight === 0) return;
    this.renderer.setSize(clientWidth, clientHeight, false);
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.camera.aspect = clientWidth / clientHeight;
    this.camera.updateProjectionMatrix();
    if (this.radius > 0) this.frameCamera(this.radius, true);
  }

  private readonly loop = (): void => {
    this.frame = requestAnimationFrame(this.loop);
    this.controls.update();
    const seconds = (performance.now() - this.startedAt) / 1000;
    for (const entry of this.nodes.values()) {
      // Pulso só para quem está executando; com movimento reduzido, o brilho fixo e o rótulo bastam.
      const pulse = entry.state === "running" && !this.options.reducedMotion ? 1 + Math.sin(seconds * 4) * 0.12 : 1;
      entry.mesh.scale.setScalar(pulse);
    }
    this.renderer.render(this.scene, this.camera);
    this.projectLabels();
  };

  private projectLabels(): void {
    const canvas = this.renderer.domElement;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    for (const entry of this.nodes.values()) {
      this.projected.copy(entry.position).project(this.camera);
      const visible = this.projected.z < 1;
      const x = ((this.projected.x + 1) / 2) * width;
      const y = ((1 - this.projected.y) / 2) * height;
      this.options.onProject(entry.id, x, y, visible);
    }
  }

  private readonly handlePointerDown = (event: PointerEvent): void => {
    this.pointerDown = { x: event.clientX, y: event.clientY };
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    const start = this.pointerDown;
    this.pointerDown = null;
    if (start === null || Math.hypot(event.clientX - start.x, event.clientY - start.y) > CLICK_TOLERANCE_PX) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const pointer = new Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(pointer, this.camera);
    const meshes: Mesh[] = [...this.nodes.values()].map((entry) => entry.mesh);
    const hit = this.raycaster.intersectObjects(meshes, false)[0];
    const id: unknown = hit?.object.userData.agentId;
    if (typeof id === "string") this.options.onSelect(id);
  };
}

