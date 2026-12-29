import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const SENSOR_WIDTH_MM = 36;
const LENS_MM = 50;
// 表示開始時のズーム倍率（0.8 倍でやや引いた見え方）
const INITIAL_ZOOM = 0.8;
// ROTATE BOW の回転速度（Z 軸まわり、度/秒）
const ROTATION_SPEED_DEG_PER_SEC = 60;

// ../bow/nodejs の SceneViewer を、チャット画面に重ねる表示用に簡略化して移設したもの。
// 透過背景・斜めビューのみ・360° オービット操作に対応する。
const CAMERA_POSITION: [number, number, number] = [0.5, 0.6, 0.36];
const CAMERA_TARGET: [number, number, number] = [-0.02, 0.0, 0.005];

function disposeMaterial(mat: THREE.Material): void {
  const m = mat as THREE.MeshStandardMaterial;
  for (const key of [
    "map",
    "normalMap",
    "roughnessMap",
    "metalnessMap",
    "aoMap",
    "emissiveMap",
  ] as const) {
    const tex = m[key];
    if (tex && typeof (tex as THREE.Texture).dispose === "function") {
      (tex as THREE.Texture).dispose();
    }
  }
  mat.dispose();
}

function disposeObject(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.geometry?.dispose();
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) if (m) disposeMaterial(m);
    }
  });
}

export class BowModelViewer {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly bounceLight: THREE.DirectionalLight;
  private readonly resizeObserver: ResizeObserver;
  private readonly modelPivot: THREE.Group;

  private modelRoot: THREE.Group | null = null;
  private loadToken = 0;
  private raf = 0;
  private needsRender = true;
  private disposed = false;
  private rotating = false;
  private lastTickTime = performance.now();

  constructor(container: HTMLElement) {
    this.container = container;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(
      Math.max(1, container.clientWidth),
      Math.max(1, container.clientHeight),
      false,
    );
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = 1.92;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    const canvas = this.renderer.domElement;
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.display = "block";
    container.appendChild(canvas);

    this.scene = new THREE.Scene();
    this.scene.background = null;
    this.modelPivot = new THREE.Group();
    this.scene.add(this.modelPivot);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = envTex;
    this.scene.environmentIntensity = 0.25;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(
      40,
      Math.max(1, container.clientWidth) /
        Math.max(1, container.clientHeight),
      0.01,
      20,
    );
    this.camera.zoom = INITIAL_ZOOM;
    this.camera.position.set(...CAMERA_POSITION);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(...CAMERA_TARGET);

    this.scene.add(new THREE.HemisphereLight(0xf4f8ff, 0xcfd6e2, 0.30));

    const keyLight = new THREE.DirectionalLight(0xfffaf2, 3.5);
    keyLight.position.set(-0.70, 0.85, -0.72);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.left = -0.5;
    keyLight.shadow.camera.right = 0.5;
    keyLight.shadow.camera.top = 0.5;
    keyLight.shadow.camera.bottom = -0.5;
    keyLight.shadow.camera.near = 0.2;
    keyLight.shadow.camera.far = 3.2;
    keyLight.shadow.bias = -0.00025;
    keyLight.shadow.normalBias = 0.0012;
    keyLight.shadow.radius = 3;
    keyLight.shadow.intensity = 1.0;
    this.scene.add(keyLight);

    const fill = new THREE.DirectionalLight(0xdbe6ff, 0.2);
    fill.position.set(0.7, 0.8, 0.8);
    this.scene.add(fill);

    this.bounceLight = new THREE.DirectionalLight(0xfff7ee, 0);
    this.bounceLight.position.set(0.18, -1.0, -0.28);
    this.scene.add(this.bounceLight);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.target.set(...CAMERA_TARGET);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.09;
    this.controls.enableRotate = true;
    this.controls.enablePan = true;
    this.controls.screenSpacePanning = true;
    this.controls.minDistance = 0.05;
    this.controls.maxDistance = 2.4;
    this.controls.minPolarAngle = 0.0005;
    this.controls.maxPolarAngle = Math.PI - 0.0005;
    this.controls.rotateSpeed = 0.65;
    this.controls.zoomSpeed = 0.85;
    this.controls.panSpeed = 0.8;
    this.controls.addEventListener("change", this.requestRender);
    this.controls.update();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.updateProjection();
    this.raf = requestAnimationFrame(this.tick);
  }

  requestRender = (): void => {
    this.needsRender = true;
  };

  /** 表示直後にサイズと描画を合わせる（非表示中に 0 サイズになっても復帰できる）。 */
  refresh(): void {
    if (this.disposed) return;
    this.handleResize();
    this.requestRender();
  }

  /** ROTATE BOW: Z 軸まわりの回転を開始／停止する。 */
  setRotating(rotating: boolean): void {
    this.rotating = rotating;
    this.lastTickTime = performance.now();
    if (rotating) this.requestRender();
  }

  private tick = (): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.tick);
    const now = performance.now();
    const deltaSec = Math.min(Math.max((now - this.lastTickTime) / 1000, 0), 0.1);
    this.lastTickTime = now;
    if (this.rotating) {
      this.modelPivot.rotation.z +=
        THREE.MathUtils.degToRad(ROTATION_SPEED_DEG_PER_SEC) * deltaSec;
      this.needsRender = true;
    }
    const changed = this.controls.update();
    if (changed) this.needsRender = true;

    const below = this.controls.target.y - this.camera.position.y;
    const k = THREE.MathUtils.smoothstep(below, -0.02, 0.22);
    const intensity = 3.3 * k;
    if (Math.abs(intensity - this.bounceLight.intensity) > 0.002) {
      this.bounceLight.intensity = intensity;
      this.needsRender = true;
    }
    if (this.needsRender) {
      this.needsRender = false;
      this.renderer.render(this.scene, this.camera);
    }
  };

  private handleResize(): void {
    if (this.disposed) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);
    this.updateProjection();
    this.requestRender();
  }

  private updateProjection(): void {
    const aspect =
      Math.max(1, this.container.clientWidth) /
      Math.max(1, this.container.clientHeight);
    const hFov = 2 * Math.atan(SENSOR_WIDTH_MM / 2 / LENS_MM);
    const vFov = aspect >= 1 ? 2 * Math.atan(Math.tan(hFov / 2) / aspect) : hFov;
    this.camera.fov = THREE.MathUtils.radToDeg(vFov);
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  async loadModel(url: string): Promise<void> {
    const token = ++this.loadToken;
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(url);
    if (this.disposed || token !== this.loadToken) {
      disposeObject(gltf.scene);
      return;
    }
    if (this.modelRoot) {
      this.modelPivot.remove(this.modelRoot);
      disposeObject(this.modelRoot);
      this.modelRoot = null;
    }
    const root = gltf.scene;
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        const m = mat as THREE.MeshPhysicalMaterial;
        if (m.name === "HorseHair") {
          m.roughness = 0.4;
          m.metalness = 0;
          m.envMapIntensity = 0.5;
          m.sheen = 0.16;
          m.sheenRoughness = 0.5;
          m.sheenColor.setRGB(1.0, 0.88, 0.7);
          m.anisotropy = 0.0;
          m.specularIntensity = 0.55;
          m.shadowSide = THREE.DoubleSide;
        } else if (m.name.startsWith("Bark")) {
          m.envMapIntensity = 0.5;
        }
        m.needsUpdate = true;
      }
    });
    this.modelRoot = root;
    this.modelPivot.add(root);
    this.requestRender();
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.controls.removeEventListener("change", this.requestRender);
    this.controls.dispose();
    if (this.modelRoot) {
      this.modelPivot.remove(this.modelRoot);
      disposeObject(this.modelRoot);
      this.modelRoot = null;
    }
    this.scene.remove(this.modelPivot);
    this.scene.environment?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
