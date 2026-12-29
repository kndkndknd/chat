import { textPrint } from "../canvasEvent";
import type { BowModelViewer } from "./modelViewer";

const BOW_MODEL_URL = "/api/bow/model.glb";

let container: HTMLDivElement | null = null;
let viewer: BowModelViewer | null = null;
let visible = false;
let rotatingRequested = false;
let loaded = false;
let loading = false;
let viewerLoading = false;

const loadModel = async (): Promise<void> => {
  if (viewer === null || loaded || loading) return;
  loading = true;
  try {
    await viewer.loadModel(BOW_MODEL_URL);
    loaded = true;
  } catch (error) {
    console.error("[bow] failed to load model:", error);
    textPrint("BOW: LOAD FAILED", { timeout: true, timeoutDuration: 2000 });
  } finally {
    loading = false;
  }
};

const show = async (): Promise<void> => {
  if (container === null) {
    const wrapper = document.getElementById("wrapper") ?? document.body;
    container = document.createElement("div");
    container.id = "bow-layer";
    // 映像・canvas の前面に重ねる。表示中はドラッグでモデルを回転できる。
    container.style.cssText =
      "position:absolute;inset:0;z-index:4;touch-action:none;";
    wrapper.appendChild(container);
  }
  container.style.display = "block";

  if (viewer === null) {
    if (viewerLoading) return;
    viewerLoading = true;
    try {
      // three.js は BOW 表示時のみ読み込む。
      const { BowModelViewer } = await import("./modelViewer");
      if (viewer === null && container !== null) {
        viewer = new BowModelViewer(container);
        viewer.setRotating(rotatingRequested);
      }
    } catch (error) {
      console.error("[bow] failed to initialize WebGL viewer:", error);
      viewer = null;
      container?.remove();
      container = null;
      return;
    } finally {
      viewerLoading = false;
    }
  }

  if (viewer === null || container === null || !visible) return;
  viewer.refresh();
  void loadModel();
};

export const setBowVisible = (next: boolean): void => {
  visible = next;
  if (!visible) {
    if (container !== null) container.style.display = "none";
    return;
  }
  void show();
};

export const setBowRotating = (rotating: boolean): void => {
  rotatingRequested = rotating;
  viewer?.setRotating(rotating);
};

export const isBowVisible = (): boolean => visible;
