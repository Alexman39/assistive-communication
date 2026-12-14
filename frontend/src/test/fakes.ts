import type { AudioLike, PiperClient, PiperVoiceInfo } from '../speech/piperClient'
import type { MicDevice, RecorderFactory, RecordingHandle } from '../speech/recorder'
import type { RecognitionLike, RecognitionResultEvent } from '../speech/types'
import type { SpeechSupport } from '../speech/support'
import type { WhisperClient, WhisperHealth, WhisperResult } from '../speech/whisperClient'

/** Scriptable stand-in for (webkit)SpeechRecognition. */
export class FakeRecognition implements RecognitionLike {
  static instances: FakeRecognition[] = []
  static failStartWith: Error | null = null
  lang = ''
  continuous = false
  interimResults = false
  maxAlternatives = 1
  started = false
  onstart: (() => void) | null = null
  onend: (() => void) | null = null
  onspeechstart: (() => void) | null = null
  onspeechend: (() => void) | null = null
  onresult: ((e: RecognitionResultEvent) => void) | null = null
  onerror: ((e: { error: string }) => void) | null = null

  constructor() {
    FakeRecognition.instances.push(this)
  }
  static get last() {
    return FakeRecognition.instances[FakeRecognition.instances.length - 1]
  }
  static reset() {
    FakeRecognition.instances = []
    FakeRecognition.failStartWith = null
  }
  start() {
    if (FakeRecognition.failStartWith) throw FakeRecognition.failStartWith
    this.started = true
  }
  stop() {
    this.end()
  }
  abort() {
    this.end()
  }
  // --- test helpers ---
  emitStart() {
    this.onstart?.()
  }
  emitResult(transcript: string, isFinal: boolean) {
    const result = Object.assign([{ transcript, confidence: 0.9 }], { isFinal })
    this.onresult?.({ resultIndex: 0, results: [result] as unknown as RecognitionResultEvent['results'] })
  }
  emitSpeechStart() {
    this.onspeechstart?.()
  }
  /** Session ends on its own, with no result and no error (observed in Chrome 159/Linux). */
  endSilently() {
    this.end()
  }
  emitError(error: string) {
    this.onerror?.({ error })
  }
  end() {
    if (!this.started) return
    this.started = false
    this.onend?.()
  }
}

export interface FakeVoice {
  name: string
  lang: string
  voiceURI: string
  localService: boolean
  default: boolean
}

export const GREEK_VOICE: FakeVoice = {
  name: 'Melina',
  lang: 'el-GR',
  voiceURI: 'melina-el',
  localService: true,
  default: false,
}
export const ENGLISH_VOICE: FakeVoice = {
  name: 'Samantha',
  lang: 'en-US',
  voiceURI: 'samantha-en',
  localService: true,
  default: true,
}

type Utterance = {
  text: string
  lang: string
  rate: number
  voice: FakeVoice | null
  onstart: (() => void) | null
  onend: (() => void) | null
  onerror: ((e: { error: string }) => void) | null
}

/** Records utterances; tests drive start/end events explicitly. */
export class FakeSynth {
  voices: FakeVoice[]
  spoken: Utterance[] = []
  current: Utterance | null = null
  cancelCount = 0
  paused = false
  private listeners = new Set<() => void>()

  constructor(voices: FakeVoice[] = [GREEK_VOICE, ENGLISH_VOICE]) {
    this.voices = voices
  }
  getVoices() {
    return this.voices
  }
  addEventListener(_: string, l: () => void) {
    this.listeners.add(l)
  }
  removeEventListener(_: string, l: () => void) {
    this.listeners.delete(l)
  }
  setVoices(v: FakeVoice[]) {
    this.voices = v
    this.listeners.forEach((l) => l())
  }
  speak(u: Utterance) {
    this.spoken.push(u)
    this.current = u
  }
  cancel() {
    this.cancelCount++
    const u = this.current
    this.current = null
    u?.onerror?.({ error: 'interrupted' })
  }
  pause() {
    this.paused = true
  }
  resume() {
    this.paused = false
  }
  // --- test helpers ---
  startCurrent() {
    this.current?.onstart?.()
  }
  finishCurrent() {
    const u = this.current
    this.current = null
    u?.onstart?.()
    u?.onend?.()
  }
  failCurrent(error: string) {
    const u = this.current
    this.current = null
    u?.onerror?.({ error })
  }
}

/** Minimal SpeechSynthesisUtterance for jsdom, which lacks it. */
export class FakeUtterance {
  lang = ''
  rate = 1
  voice: FakeVoice | null = null
  onstart: (() => void) | null = null
  onend: (() => void) | null = null
  onerror: ((e: { error: string }) => void) | null = null
  text: string
  constructor(text: string) {
    this.text = text
  }
}

/** Fake microphone recorder. */
export class FakeRecorder implements RecorderFactory {
  startError: unknown = null
  /** Simulates a microphone that delivers no data (e.g. a Bluetooth headset that switched profile). */
  emptyAudio = false
  deviceLabel = 'Logitech USB Webcam Mic'
  /** Input level (RMS) the fake microphone reports; null = browser cannot measure. */
  levelValue: number | null = 0.1
  devices: MicDevice[] = [
    { deviceId: 'cam', label: 'Logitech USB Webcam Mic' },
    { deviceId: 'bt', label: 'WH-CH720N' },
  ]
  /** deviceId requested by each start() call ('' = system default). */
  requested: string[] = []
  active = 0
  stopped = 0
  cancelled = 0
  private current: RecordingHandle | null = null
  private listeners = new Set<() => void>()
  async listDevices() {
    return this.devices
  }
  onDevicesChanged(cb: () => void) {
    this.listeners.add(cb)
    return () => void this.listeners.delete(cb)
  }
  /** Simulates plugging in / removing a microphone. */
  changeDevices(devices: MicDevice[]) {
    this.devices = devices
    this.listeners.forEach((cb) => cb())
  }
  /** Simulates the microphone track ending mid-recording (device unplugged or disconnected). */
  endTrack() {
    this.current?.onInterrupted?.()
  }
  async start(opts: { deviceId?: string } = {}): Promise<RecordingHandle> {
    if (this.startError) throw this.startError
    this.requested.push(opts.deviceId ?? '')
    const known = this.devices.find((d) => d.deviceId === opts.deviceId)
    const usedFallback = Boolean(opts.deviceId) && !known
    this.active++
    const handle: RecordingHandle = {
      deviceLabel: known?.label ?? this.deviceLabel,
      usedFallback,
      level: () => this.levelValue,
      stop: async () => {
        this.active--
        this.stopped++
        return new Blob(this.emptyAudio ? [] : ['fake-audio'], { type: 'audio/webm;codecs=opus' })
      },
      cancel: () => {
        this.active--
        this.cancelled++
      },
    }
    this.current = handle
    return handle
  }
}

/** Fake Whisper API; transcriptions resolve when the test calls `respond` or `fail`. */
export class FakeWhisper implements WhisperClient {
  healthy = true
  calls: { audio: Blob; lang: string }[] = []
  private pending: { resolve: (r: WhisperResult) => void; reject: (e: unknown) => void } | null = null
  async health(): Promise<WhisperHealth> {
    if (!this.healthy) throw new Error('down')
    return { status: 'ok', model: 'small', loaded: true }
  }
  transcribe(audio: Blob, lang: string): Promise<WhisperResult> {
    this.calls.push({ audio, lang })
    return new Promise((resolve, reject) => {
      this.pending = { resolve, reject }
    })
  }
  respond(text: string) {
    this.pending?.resolve({ text, language: 'el', audio_duration_s: 2.5, processing_ms: 800, model: 'small' })
    this.pending = null
  }
  fail(err: unknown) {
    this.pending?.reject(err)
    this.pending = null
  }
}

/** Fake local Piper TTS API; synthesis resolves when the test calls `respond` or `fail`. */
export class FakePiper implements PiperClient {
  available: PiperVoiceInfo[] = [{ id: 'el_GR-joy-medium', language: 'el-GR', quality: 'medium' }]
  down = false
  calls: { text: string; lang: string; rate: number; signal?: AbortSignal }[] = []
  private pending: { resolve: (b: Blob) => void; reject: (e: unknown) => void } | null = null
  async voices() {
    if (this.down) throw new Error('down')
    return this.available
  }
  synthesize(text: string, lang: string, rate: number, signal?: AbortSignal): Promise<Blob> {
    this.calls.push({ text, lang, rate, signal })
    return new Promise((resolve, reject) => {
      this.pending = { resolve, reject }
      signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
    })
  }
  respond() {
    this.pending?.resolve(new Blob(['RIFF'], { type: 'audio/wav' }))
    this.pending = null
  }
  fail(err: unknown) {
    this.pending?.reject(err)
    this.pending = null
  }
}

/** Fake <audio> element: tests drive playback with `end()` / `error()`. */
export class FakeAudio implements AudioLike {
  static all: FakeAudio[] = []
  static get last() {
    return FakeAudio.all[FakeAudio.all.length - 1]
  }
  plays = 0
  pauses = 0
  playbackRate = 1
  onended: ((ev: Event) => void) | null = null
  onerror: ((ev: Event | string) => void) | null = null
  src: string
  constructor(src: string) {
    this.src = src
    FakeAudio.all.push(this)
  }
  async play() {
    this.plays++
  }
  pause() {
    this.pauses++
  }
  end() {
    this.onended?.(new Event('ended'))
  }
  error() {
    this.onerror?.(new Event('error'))
  }
}

export function makeSupport(overrides: Partial<SpeechSupport> = {}, synth = new FakeSynth()): SpeechSupport {
  return {
    secureContext: true,
    recognition: FakeRecognition,
    synthesis: synth as unknown as SpeechSynthesis,
    mediaDevices: true,
    recorder: new FakeRecorder(),
    whisper: new FakeWhisper(),
    piper: new FakePiper(),
    createAudio: (src: string) => new FakeAudio(src),
    ...overrides,
  }
}
