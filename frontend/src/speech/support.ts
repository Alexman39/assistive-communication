import type { RecognitionConstructor } from './types'

export interface SpeechSupport {
  /** Page served over HTTPS or localhost; required for microphone access. */
  secureContext: boolean
  recognition: RecognitionConstructor | null
  synthesis: SpeechSynthesis | null
  mediaDevices: boolean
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
  }
}
