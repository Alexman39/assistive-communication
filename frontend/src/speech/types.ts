/**
 * Minimal typings for the Web Speech API recognition interface.
 * SpeechRecognition is not part of every TypeScript DOM lib and is still
 * prefixed (webkitSpeechRecognition) in Chromium and Safari, so we declare
 * only the surface this app uses.
 */

export interface RecognitionAlternative {
  readonly transcript: string
  readonly confidence: number
}

export interface RecognitionResult {
  readonly isFinal: boolean
  readonly length: number
  readonly [index: number]: RecognitionAlternative
}

export interface RecognitionResultList {
  readonly length: number
  readonly [index: number]: RecognitionResult
}

export interface RecognitionResultEvent {
  readonly resultIndex: number
  readonly results: RecognitionResultList
}

export interface RecognitionErrorEvent {
  readonly error: string
  readonly message?: string
}

export interface RecognitionLike {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  onstart: (() => void) | null
  onend: (() => void) | null
  onspeechstart: (() => void) | null
  onspeechend: (() => void) | null
  onresult: ((event: RecognitionResultEvent) => void) | null
  onerror: ((event: RecognitionErrorEvent) => void) | null
  start(): void
  stop(): void
  abort(): void
}

export type RecognitionConstructor = new () => RecognitionLike

/** Engines are named so measurements can be attributed (thesis evaluation). */
export type SttEngine = 'web-speech-api'
export type TtsEngine = 'web-speech-synthesis'
