import { createMediaRecorderFactory, type RecorderFactory } from './recorder'
import type { RecognitionConstructor } from './types'
import { createWhisperClient, type WhisperClient } from './whisperClient'
import { createPiperClient, type AudioLike, type PiperClient } from './piperClient'

export interface SpeechSupport {
  /** Page served over HTTPS or localhost; required for microphone access. */
  secureContext: boolean
  recognition: RecognitionConstructor | null
  synthesis: SpeechSynthesis | null
  mediaDevices: boolean
  /** Microphone recording for server-side recognition; null if unsupported. */
  recorder: RecorderFactory | null
  /** Local Whisper speech API (same origin, proxied by Vite in development). */
  whisper: WhisperClient
  /** Local Piper text-to-speech API (optional on the server). */
  piper: PiperClient
  createAudio: (src: string) => AudioLike
}

type SpeechWindow = Window & {
  SpeechRecognition?: RecognitionConstructor
  webkitSpeechRecognition?: RecognitionConstructor
}

export function detectSupport(win: Window = window): SpeechSupport {
  const w = win as SpeechWindow
  return {
    secureContext: Boolean(win.isSecureContext),
    recognition: w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null,
    synthesis: 'speechSynthesis' in win ? win.speechSynthesis : null,
    mediaDevices: Boolean(win.navigator?.mediaDevices?.getUserMedia),
    recorder: createMediaRecorderFactory(win),
    whisper: createWhisperClient(),
    piper: createPiperClient(),
    createAudio: (src) => new Audio(src),
  }
}
