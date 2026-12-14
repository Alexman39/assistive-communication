/**
 * Microphone recording for server-side recognition (Whisper) and the microphone check.
 * Wraps getUserMedia + MediaRecorder (+ an AnalyserNode for the input level) behind a
 * small interface so the UI logic can be tested with a fake.
 */

export interface MicDevice {
  deviceId: string
  /** OS name; empty until the user has granted microphone permission once. */
  label: string
}

export interface RecordingHandle {
  /** The OS name of the microphone in use (empty if the browser hides it). */
  deviceLabel: string
  /** True if the requested microphone was unavailable and the system default was used. */
  usedFallback: boolean
  /** Current input level (RMS, 0–1), or null if the browser cannot measure it. */
  level(): number | null
  /** Set by the caller; invoked if the microphone stops delivering audio mid-recording. */
  onInterrupted?: () => void
  /** Stops recording, releases the microphone and resolves with the audio. */
  stop(): Promise<Blob>
  /** Stops and discards (e.g. on unmount). */
  cancel(): void
}

export interface RecorderFactory {
  /** deviceId '' or undefined = system default microphone. */
  start(opts?: { deviceId?: string }): Promise<RecordingHandle>
  listDevices(): Promise<MicDevice[]>
  /** Calls back when microphones are plugged in or removed; returns an unsubscribe function. */
  onDevicesChanged(cb: () => void): () => void
}

/** Preferred container/codec order; Whisper (via FFmpeg/PyAV) decodes all of them. */
const MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm']

export function pickMimeType(isSupported: (type: string) => boolean): string | undefined {
  return MIME_CANDIDATES.find((t) => isSupported(t))
}

/** Root-mean-square amplitude of a block of samples (-1..1). Speech is typically 0.02–0.3. */
export function rms(samples: ArrayLike<number>): number {
  if (samples.length === 0) return 0
  let sum = 0
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i]
  return Math.sqrt(sum / samples.length)
}

/** Chrome/Edge list pseudo-devices that duplicate a real one; the UI has its own "default" entry. */
const PSEUDO_DEVICE_IDS = new Set(['default', 'communications'])

export function toMicDevices(devices: MediaDeviceInfo[]): MicDevice[] {
  return devices
    .filter((d) => d.kind === 'audioinput' && !PSEUDO_DEVICE_IDS.has(d.deviceId))
    .map((d) => ({ deviceId: d.deviceId, label: d.label }))
}

type AudioWindow = Window & { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }

function createLevelReader(win: Window, stream: MediaStream): { read: () => number | null; close: () => void } {
  const Ctx = (win as AudioWindow).AudioContext ?? (win as AudioWindow).webkitAudioContext
  if (!Ctx) return { read: () => null, close: () => {} }
  try {
    const ctx = new Ctx()
    void ctx.resume?.().catch(() => {})
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 2048
    ctx.createMediaStreamSource(stream).connect(analyser)
    const buf = new Float32Array(analyser.fftSize)
    return {
      read: () => {
        analyser.getFloatTimeDomainData(buf)
        return rms(buf)
      },
      close: () => void ctx.close().catch(() => {}),
    }
  } catch {
    return { read: () => null, close: () => {} }
  }
}

const isMissingDevice = (err: unknown) => {
  const name = (err as { name?: string })?.name
  return name === 'OverconstrainedError' || name === 'NotFoundError'
}

export function createMediaRecorderFactory(win: Window = window): RecorderFactory | null {
  const MR = (win as Window & { MediaRecorder?: typeof MediaRecorder }).MediaRecorder
  const md = win.navigator.mediaDevices
  if (!MR || !md?.getUserMedia) return null

  const open = (deviceId?: string) =>
    md.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        channelCount: 1,
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      },
    })

  return {
    async listDevices() {
      if (!md.enumerateDevices) return []
      return toMicDevices(await md.enumerateDevices())
    },

    onDevicesChanged(cb) {
      md.addEventListener?.('devicechange', cb)
      return () => md.removeEventListener?.('devicechange', cb)
    },

    async start(opts = {}) {
      // getUserMedia rejects with NotAllowedError / NotFoundError / NotReadableError,
      // which the hooks map to user-facing messages.
      let stream: MediaStream
      let usedFallback = false
      try {
        stream = await open(opts.deviceId || undefined)
      } catch (err) {
        // The chosen microphone was unplugged or renamed: fall back to the system default.
        if (!opts.deviceId || !isMissingDevice(err)) throw err
        stream = await open()
        usedFallback = true
      }

      const mimeType = pickMimeType((t) => MR.isTypeSupported(t))
      const recorder = new MR(stream, mimeType ? { mimeType } : undefined)
      const meter = createLevelReader(win, stream)
      const chunks: Blob[] = []
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data)
      }
      const release = () => {
        meter.close()
        stream.getTracks().forEach((t) => t.stop())
      }
      const track = stream.getAudioTracks()[0]
      recorder.start(250)

      const handle: RecordingHandle = {
        deviceLabel: track?.label ?? '',
        usedFallback,
        level: meter.read,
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

/** RMS above which we consider that the microphone picked up sound (speech is ~0.02–0.3). */
export const SOUND_THRESHOLD = 0.01

/** Maps RMS to a 0–1 meter position; speech at normal volume lands around the middle. */
export const meterValue = (level: number) => Math.min(1, level * 5)
