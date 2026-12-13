/**
 * Microphone recording for server-side recognition (Whisper).
 * Wraps getUserMedia + MediaRecorder behind a small interface so the UI
 * logic can be tested with a fake.
 */

export interface RecordingHandle {
  /** The OS name of the microphone in use (empty if the browser hides it). */
  deviceLabel: string
  /** Set by the caller; invoked if the microphone stops delivering audio mid-recording. */
  onInterrupted?: () => void
  /** Stops recording, releases the microphone and resolves with the audio. */
  stop(): Promise<Blob>
  /** Stops and discards (e.g. on unmount). */
  cancel(): void
}

export interface RecorderFactory {
  start(): Promise<RecordingHandle>
}

/** Preferred container/codec order; Whisper (via FFmpeg/PyAV) decodes all of them. */
const MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm']

export function pickMimeType(isSupported: (type: string) => boolean): string | undefined {
  return MIME_CANDIDATES.find((t) => isSupported(t))
}

export function createMediaRecorderFactory(win: Window = window): RecorderFactory | null {
  const MR = (win as Window & { MediaRecorder?: typeof MediaRecorder }).MediaRecorder
  if (!MR || !win.navigator.mediaDevices?.getUserMedia) return null

  return {
    async start() {
      // getUserMedia rejects with NotAllowedError / NotFoundError / NotReadableError,
      // which the hook maps to user-facing messages.
      const stream = await win.navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
      })
      const mimeType = pickMimeType((t) => MR.isTypeSupported(t))
      const recorder = new MR(stream, mimeType ? { mimeType } : undefined)
      const chunks: Blob[] = []
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data)
      }
      const release = () => stream.getTracks().forEach((t) => t.stop())
      const track = stream.getAudioTracks()[0]
      recorder.start(250)

      const handle: RecordingHandle = {
        deviceLabel: track?.label ?? '',
        stop: () =>
          new Promise<Blob>((resolve, reject) => {
            recorder.onstop = () => {
              release()
              resolve(new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' }))
            }
            recorder.onerror = () => {
              release()
              reject(new Error('recorder-error'))
            }
            recorder.stop()
          }),
        cancel: () => {
          if (recorder.state !== 'inactive') recorder.stop()
          release()
        },
      }
      // The track ends when the device disappears, e.g. a Bluetooth headset disconnects
      // or switches profile. Only our own release() also ends it, after recording stopped.
      track?.addEventListener('ended', () => {
        if (recorder.state === 'recording') handle.onInterrupted?.()
      })
      return handle
    },
  }
}
