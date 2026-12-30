import {
  collectStatusData,
  type StatusData,
  type StatusSnapshot,
} from "../cmd/status";
import { ioState } from "../state/states/ioState";

export const DEFAULT_STATUS_STREAM_INTERVAL_MS = 150;
const MIN_STATUS_STREAM_INTERVAL_MS = 20;

// ステータス変化を検知する間隔。環境変数で上書きできる。
export const resolveStatusStreamIntervalMs = (
  raw: string | undefined = process.env.STATUS_STREAM_INTERVAL_MS,
): number => {
  if (raw === undefined || raw.trim() === "") {
    return DEFAULT_STATUS_STREAM_INTERVAL_MS;
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || value < MIN_STATUS_STREAM_INTERVAL_MS) {
    return DEFAULT_STATUS_STREAM_INTERVAL_MS;
  }
  return Math.floor(value);
};

type StatusStreamDeps = {
  collect?: () => StatusData;
  send?: (id: string, snapshot: StatusSnapshot) => void;
  intervalMs?: () => number;
  now?: () => number;
};

// 購読者ごとに最新ステータスを push する。状態は間隔ごとにスナップショットを
// 比較して変化時のみ配信する（変更箇所ごとのフック漏れを避けるため）。
export class StatusStream {
  private subscribers = new Set<string>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private revision = 0;
  private lastSerialized: string | null = null;
  private lastSnapshot: StatusSnapshot | null = null;
  private readonly collect: () => StatusData;
  private readonly send: (id: string, snapshot: StatusSnapshot) => void;
  private readonly intervalMs: () => number;
  private readonly now: () => number;

  constructor(deps: StatusStreamDeps = {}) {
    this.collect = deps.collect ?? collectStatusData;
    this.send =
      deps.send ??
      ((id, snapshot) => {
        ioState.io?.to(id).emit("statusFromServer", snapshot);
      });
    this.intervalMs = deps.intervalMs ?? (() => resolveStatusStreamIntervalMs());
    this.now = deps.now ?? (() => Date.now());
  }

  getSubscriberIds(): string[] {
    return Array.from(this.subscribers);
  }

  // 現在の状態を比較し、変化していれば revision を進めたスナップショットを返す。
  refresh(): { snapshot: StatusSnapshot; changed: boolean } {
    const data = this.collect();
    const serialized = JSON.stringify(data);
    if (this.lastSnapshot !== null && serialized === this.lastSerialized) {
      return { snapshot: this.lastSnapshot, changed: false };
    }
    this.revision += 1;
    this.lastSerialized = serialized;
    this.lastSnapshot = {
      revision: this.revision,
      generatedAt: this.now(),
      ...data,
    };
    return { snapshot: this.lastSnapshot, changed: true };
  }

  // 購読開始時に現在のスナップショットを1回送る。
  subscribe(id: string): void {
    this.subscribers.add(id);
    const { snapshot } = this.refresh();
    this.send(id, snapshot);
    this.ensureTimer();
  }

  unsubscribe(id: string): void {
    this.subscribers.delete(id);
    if (this.subscribers.size === 0) {
      this.stopTimer();
    }
  }

  private ensureTimer(): void {
    if (this.timer !== null) return;
    this.timer = setInterval(() => {
      const { snapshot, changed } = this.refresh();
      if (!changed) return;
      for (const id of this.subscribers) {
        this.send(id, snapshot);
      }
    }, this.intervalMs());
  }

  private stopTimer(): void {
    if (this.timer === null) return;
    clearInterval(this.timer);
    this.timer = null;
  }
}

export const statusStream = new StatusStream();

export const subscribeStatus = (id: string): void => {
  statusStream.subscribe(id);
};

export const unsubscribeStatus = (id: string): void => {
  statusStream.unsubscribe(id);
};

export const getStatusSnapshot = (): StatusSnapshot => {
  return statusStream.refresh().snapshot;
};
