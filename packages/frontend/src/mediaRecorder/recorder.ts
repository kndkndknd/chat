export type Container = 'webm' | 'ogg'

export type Recording = {
  container: Container
  mimeType: string
  blob: Blob
  // 録音元音声トラックのサンプルレート (Hz)。取得できない場合は undefined。
  sampleRate?: number
}

export type RecordOptions = {
  signal?: AbortSignal
}

const createAbortError = (): Error => {
  const error = new Error('recording aborted')
  error.name = 'AbortError'
  return error
}

/**
 * 映像は VP9 固定。コンテナごとに候補を並べ、ブラウザが実際に
 * サポートしている最初の MIME タイプを採用する。
 */
const MIME_CANDIDATES: Record<Container, string[]> = {
  webm: [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs="vp9,opus"',
    'video/webm;codecs=vp9',
  ],
  ogg: [
    'video/ogg;codecs=vp9,opus',
    'video/ogg;codecs="vp9,opus"',
    'video/ogg;codecs=vp9',
  ],
}

/**
 * MediaStream の先頭音声トラックから録音元のサンプルレートを取得する。
 * ブラウザが getSettings().sampleRate に対応していない場合は undefined。
 */
export function getAudioSampleRate(stream: MediaStream): number | undefined {
  const track = stream.getAudioTracks?.()[0]
  const rate = track?.getSettings?.().sampleRate
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) {
    return undefined
  }
  return rate
}

export function pickMimeType(container: Container): string | null {
  if (typeof MediaRecorder === 'undefined') return null
  return (
    MIME_CANDIDATES[container].find((type) =>
      MediaRecorder.isTypeSupported(type),
    ) ?? null
  )
}

/**
 * 録画するコンテナを優先順 (WebM → Ogg) で 1 つ返す。
 * WebM が録画可能なら Ogg は録画しない（送信・base64 変換のコスト削減。
 * 取得側 getVideoBuffer も WebM 優先のため実害はない）。
 */
export function supportedContainers(): { container: Container; mimeType: string }[] {
  const webm = pickMimeType('webm')
  if (webm) return [{ container: 'webm', mimeType: webm }]
  const ogg = pickMimeType('ogg')
  return ogg ? [{ container: 'ogg', mimeType: ogg }] : []
}

// export function requestMedia(): Promise<MediaStream> {
//   return navigator.mediaDevices.getUserMedia({
//     video: { width: { ideal: 1280 }, height: { ideal: 720 } },
//     audio: true,
//   })
// }

/**
 * 1 本の MediaStream に対して MediaRecorder を 1 つ動かし、
 * durationMs 経過後に停止して Blob を返す。
 */
function recordOne(
  stream: MediaStream,
  container: Container,
  mimeType: string,
  durationMs: number,
  signal?: AbortSignal,
  sampleRate?: number,
): Promise<Recording> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError())
      return
    }

    const recorder = new MediaRecorder(stream, { mimeType })
    const chunks: Blob[] = []
    let timer: ReturnType<typeof setTimeout> | null = null
    let aborted = false

    const cleanup = () => {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      signal?.removeEventListener('abort', onAbort)
    }

    const onAbort = () => {
      aborted = true
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      if (recorder.state !== 'inactive') {
        recorder.stop()
      } else {
        cleanup()
        reject(createAbortError())
      }
    }

    recorder.addEventListener('dataavailable', (event) => {
      if (event.data.size > 0) chunks.push(event.data)
    })

    recorder.addEventListener('error', (event) => {
      cleanup()
      reject((event as ErrorEvent).error ?? new Error(`${mimeType} の録画に失敗しました`))
    })

    recorder.addEventListener('stop', () => {
      cleanup()
      if (aborted) {
        reject(createAbortError())
        return
      }
      resolve({
        container,
        mimeType,
        // recorder.mimeType にはブラウザが確定させた完全な値が入る
        blob: new Blob(chunks, { type: recorder.mimeType || mimeType }),
        ...(sampleRate !== undefined ? { sampleRate } : {}),
      })
    })

    signal?.addEventListener('abort', onAbort, { once: true })

    recorder.start()
    timer = setTimeout(() => {
      if (recorder.state !== 'inactive') recorder.stop()
    }, durationMs)
  })
}

/**
 * 優先コンテナ (WebM → Ogg) のうち利用可能なものを、
 * 同一ストリームから録画する。
 */
export function recordAll(
  stream: MediaStream,
  durationMs: number,
  options?: RecordOptions,
): Promise<Recording[]> {
  const targets = supportedContainers()
  if (targets.length === 0) {
    return Promise.reject(
      new Error('VP9 で録画できるコンテナ (WebM / Ogg) がこのブラウザにありません'),
    )
  }
  const sampleRate = getAudioSampleRate(stream)
  return Promise.all(
    targets.map(({ container, mimeType }) =>
      recordOne(
        stream,
        container,
        mimeType,
        durationMs,
        options?.signal,
        sampleRate,
      ),
    ),
  )
}

export function stopStream(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop()
}
