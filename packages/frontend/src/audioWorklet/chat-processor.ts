// mic-buffer-processor.ts
// 型宣言（TS用の最小宣言。プロジェクトでは @types/webaudioapi 等を併用してください）
declare const processorSampleRate: number;
declare function registerProcessor(
  name: string,
  ChatProcessor: typeof AudioWorkletProcessor,
): void;

// bufferSizeState.bufferSize と揃える（frames 単位）。
const DEFAULT_BUFFER_SIZE = 8192;

interface ChatProcessorOptions {
  processorOptions?: {
    initialBufferLengthState?: number;
  };
}

class ChatProcessor extends AudioWorkletProcessor {
  private bufferLengthState = 0;
  private targetFrames = 0;
  private bufferIndex = 0;
  private rawBuffer: Float32Array;
  private cleanBuffer: Float32Array;
  private bufferSize: number;

  constructor(options?: ChatProcessorOptions) {
    super();
    this.bufferSize = DEFAULT_BUFFER_SIZE;
    this.rawBuffer = new Float32Array(this.bufferSize);
    this.cleanBuffer = new Float32Array(this.bufferSize);
    this.bufferIndex = 0;

    this.port.onmessage = (event) => {
      const { type, payload } = event.data ?? {};
      if (type === "updateBufferLengthState") {
        const next = Math.max(1, Number(payload) | 0);
        if (next !== this.bufferLengthState) {
          this.bufferLengthState = next;
          this.targetFrames = 128 * this.bufferLengthState;
          // 途中の残量は破棄し、新サイズでバッファを再割当
          this.bufferIndex = 0;
          this.bufferSize = this.targetFrames;
          this.rawBuffer = new Float32Array(this.bufferSize);
          this.cleanBuffer = new Float32Array(this.bufferSize);
          this.port.postMessage({
            type: "log",
            payload: `bufferLengthState -> ${this.bufferLengthState} (targetFrames=${this.targetFrames})`,
          });
        }
      } else if (type === "setBufferSize") {
        const newSize: number = payload;
        if (!Number.isInteger(newSize) || newSize < 128) {
          this.port.postMessage({
            type: "error",
            payload: `Invalid buffer size: ${newSize}. Must be integer >= 128.`,
          });
          return;
        }
        this.bufferSize = newSize;
        this.rawBuffer = new Float32Array(this.bufferSize);
        this.cleanBuffer = new Float32Array(this.bufferSize);
        this.bufferIndex = 0;
        this.port.postMessage({
          type: "log",
          payload: `Buffer size updated to ${this.bufferSize} frames.`,
        });
      }
    };
  }

  process(
    inputs: Float32Array[][],
    _outputs: Float32Array[][],
    _parameters: Record<string, Float32Array>,
  ): boolean {
    // input 0: 生マイク、input 1: NLMS 後のマイク。
    // NLMS が使えない環境では同じノードが両方へ接続されるため、
    // 欠けている側はもう片方で補う。
    const rawInput = inputs[0]?.[0];
    const cleanInput = inputs[1]?.[0];
    if (!rawInput && !cleanInput) return true;

    const raw = rawInput ?? cleanInput!;
    const clean = cleanInput ?? rawInput!;
    const length = Math.max(raw.length, clean.length);

    for (let i = 0; i < length; i++) {
      this.rawBuffer[this.bufferIndex] = raw[i] ?? 0;
      this.cleanBuffer[this.bufferIndex] = clean[i] ?? 0;
      this.bufferIndex++;

      if (this.bufferIndex >= this.bufferSize) {
        const rawTransfer = this.rawBuffer.buffer.slice(0);
        const cleanTransfer = this.cleanBuffer.buffer.slice(0);
        this.port.postMessage(
          {
            type: "buffer",
            payload: { raw: rawTransfer, clean: cleanTransfer },
          },
          [rawTransfer, cleanTransfer],
        );

        this.rawBuffer = new Float32Array(this.bufferSize);
        this.cleanBuffer = new Float32Array(this.bufferSize);
        this.bufferIndex = 0;
      }
    }

    return true;
  }
}

registerProcessor("chat-processor", ChatProcessor);
