/**
 * In-memory measurement log for the feasibility study (protocol doc 05).
 * Nothing is persisted or sent anywhere; the user can export it as JSON.
 *
 * Definitions (must match docs/TEST_PROTOCOL.md):
 *  - stt.latencyFromSpeechEndMs: recognizer `speechend` event -> final result
 *    received. Proxy for "end of audio capture -> transcription available".
 *  - stt.latencyFromStopMs: user pressed Stop -> final result received.
 *    For Whisper this includes encoding, upload, decoding and inference
 *    (serverProcessingMs is the inference share).
 *  - tts.latencyToStartMs: speak() called -> first utterance `start` event.
 *    Proxy for "first audible output"; the browser fires `start` when the
 *    engine begins speaking, not when sound reaches the speaker.
 */

export type Measurement =
  | {
      kind: 'stt'
      engine: string
      lang: string
      at: string
      text: string
      words: number
      latencyFromSpeechEndMs: number | null
      latencyFromStopMs: number | null
      /** Whisper only: model inference time reported by the server. */
      serverProcessingMs?: number
      /** Whisper only: decoded length of the uploaded recording. */
      audioDurationS?: number
    }
  | {
      kind: 'tts'
      engine: string
      lang: string
      voice: string | null
      at: string
      chars: number
      chunks: number
      latencyToStartMs: number | null
      outcome: 'completed' | 'stopped' | 'error'
      error?: string
    }

type Listener = () => void

let entries: Measurement[] = []
const listeners = new Set<Listener>()

export const metrics = {
  add(entry: Measurement) {
    entries = [...entries, entry]
    listeners.forEach((l) => l())
  },
  clear() {
    entries = []
    listeners.forEach((l) => l())
  },
  all(): Measurement[] {
    return entries
  },
  subscribe(listener: Listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
}

export function countWords(text: string): number {
  return text.trim() ? text.trim().split(/\s+/u).length : 0
}

export function now(): number {
  return performance.now()
}

export function environmentSnapshot() {
  return {
    userAgent: navigator.userAgent,
    language: navigator.language,
    exportedAt: new Date().toISOString(),
  }
}
