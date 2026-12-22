import { ClientAudioAccumulator } from "./audio.js";

export type TranscribeFn = (
  rawPcm: Buffer,
  sampleRate: number,
  clientId: string,
) => Promise<string>;

export type SendResultFn = (clientId: string, text: string) => void;

type PendingChunk = {
  clientId: string;
  rawPcm: Buffer;
  sampleRate: number;
};

/**
 * 2 秒チャンクごとに文字起こしを直列実行する。
 * busy 中に届いたチャンクは最新 1 件だけを保持し、古いものは破棄して
 * 遅延の積み上がりを防ぐ。
 */
export class TranscriptionPipeline {
  private readonly accumulators = new Map<string, ClientAudioAccumulator>();
  private busy = false;
  private pending: PendingChunk | null = null;

  constructor(
    private readonly transcribe: TranscribeFn,
    private readonly sendResult: SendResultFn,
  ) {}

  pushAudio(clientId: string, audio: Buffer, sampleRate: number): void {
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) return;
    let accumulator = this.accumulators.get(clientId);
    if (!accumulator) {
      accumulator = new ClientAudioAccumulator();
      this.accumulators.set(clientId, accumulator);
    }
    const chunk = accumulator.push(audio, sampleRate);
    if (!chunk) return;
    if (this.busy) {
      this.pending = { clientId, ...chunk };
      return;
    }
    void this.process(clientId, chunk.rawPcm, chunk.sampleRate);
  }

  private async process(
    clientId: string,
    rawPcm: Buffer,
    sampleRate: number,
  ): Promise<void> {
    this.busy = true;
    try {
      const text = await this.transcribe(rawPcm, sampleRate, clientId);
      if (text.trim()) this.sendResult(clientId, text);
    } catch (error) {
      console.error(
        `[whisper-bridge] transcribe failed (client=${clientId}):`,
        error,
      );
    } finally {
      this.busy = false;
      const next = this.pending;
      this.pending = null;
      if (next) {
        void this.process(next.clientId, next.rawPcm, next.sampleRate);
      }
    }
  }

  isBusy(): boolean {
    return this.busy;
  }

  getPending(): PendingChunk | null {
    return this.pending;
  }

  removeClient(clientId: string): void {
    this.accumulators.delete(clientId);
  }
}
