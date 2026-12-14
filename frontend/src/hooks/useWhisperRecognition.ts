import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { describeRecognitionError } from '../speech/recognitionErrors'
import { countWords, metrics, now } from '../speech/metrics'
import { SOUND_THRESHOLD, type RecorderFactory, type RecordingHandle } from '../speech/recorder'
import { MSG_NO_AUDIO, SttServiceError, type WhisperClient } from '../speech/whisperClient'
import type { Announce } from './useAnnouncer'
import type { RecognitionStatus } from './useSpeechRecognition'

/** Recordings are capped so uploads stay small and the CPU stays responsive. */
export const MAX_RECORDING_MS = 120_000
/** If no sound has arrived after this long, warn (recording continues). */
export const SILENCE_WARN_MS = 2500
const SAMPLE_MS = 150

export const MSG_FALLBACK_MIC =
  'Το επιλεγμένο μικρόφωνο δεν βρέθηκε· χρησιμοποιείται το προεπιλεγμένο μικρόφωνο του συστήματος.'

interface Options {
  recorder: RecorderFactory | null
  client: WhisperClient
  lang: string
  /** '' = system default microphone. */
  deviceId?: string
  announce: Announce
  onFinal: (text: string) => void
  /** Called once the microphone is open (device names become available after permission). */
  onStarted?: () => void
}

/** Maps getUserMedia DOMException names to the same messages as the browser engine. */
export function microphoneError(err: unknown): string {
  const name = (err as { name?: string })?.name
  if (name === 'NotAllowedError' || name === 'SecurityError') return describeRecognitionError('not-allowed').message
  if (name === 'NotFoundError' || name === 'NotReadableError' || name === 'OverconstrainedError')
    return describeRecognitionError('audio-capture').message
  return `Δεν ήταν δυνατή η έναρξη της ηχογράφησης: ${(err as Error)?.message ?? String(err)}`
}

/**
 * Record-then-transcribe with the local Whisper server.
 * Status: idle → starting → listening (recording) → transcribing → idle.
 * No interim text: Whisper transcribes the whole recording after Stop.
 */
export function useWhisperRecognition({ recorder, client, lang, deviceId = '', announce, onFinal, onStarted }: Options) {
  const [status, setStatus] = useState<RecognitionStatus>('idle')
  const [error, setError] = useState<string | null>(null)
  const [device, setDevice] = useState('')
  const [level, setLevel] = useState<number | null>(null)
  const [warning, setWarning] = useState<string | null>(null)
  const sampler = useRef<number | null>(null)
  const handle = useRef<RecordingHandle | null>(null)
  const abort = useRef<AbortController | null>(null)
  const capTimer = useRef<number | null>(null)
  const busy = useRef(false)
  const onFinalRef = useRef(onFinal)
  const stopRef = useRef<() => void>(() => {})
  useLayoutEffect(() => {
    onFinalRef.current = onFinal
  })

  const fail = useCallback(
    (msg: string) => {
      setError(msg)
      setStatus('idle')
      announce(msg, 'assertive')
    },
    [announce],
  )

  const start = useCallback(async () => {
    if (!recorder || busy.current) return
    busy.current = true
    setError(null)
    setWarning(null)
    setStatus('starting')
    try {
      handle.current = await recorder.start({ deviceId })
    } catch (err) {
      busy.current = false
      fail(microphoneError(err))
      return
    }
    const h = handle.current
    onStarted?.()
    setDevice(h.deviceLabel)
    if (h.usedFallback) announce(MSG_FALLBACK_MIC, 'assertive')
    let samples = 0
    let peak: number | null = null
    let warned = false
    sampler.current = window.setInterval(() => {
      const l = h.level()
      if (l === null) return
      samples++
      peak = Math.max(peak ?? 0, l)
      setLevel(l)
      if (!warned && peak < SOUND_THRESHOLD && samples * SAMPLE_MS >= SILENCE_WARN_MS) {
        warned = true
        const name = h.deviceLabel ? ` «${h.deviceLabel}»` : ''
        const msg = `Δεν ανιχνεύεται ήχος από το μικρόφωνο${name}. Ελέγξτε ότι δεν είναι σε σίγαση ή επιλέξτε άλλο μικρόφωνο.`
        setWarning(msg)
        announce(msg, 'assertive')
      }
    }, SAMPLE_MS)
    h.onInterrupted = () => {
      announce('Το μικρόφωνο αποσυνδέθηκε· η ηχογράφηση σταμάτησε.', 'assertive')
      stopRef.current()
    }
    setStatus('listening')
    announce('Η ηχογράφηση ξεκίνησε. Μιλήστε και πατήστε «Διακοπή» όταν τελειώσετε.')
    capTimer.current = window.setTimeout(() => {
      announce('Έφτασε το μέγιστο όριο των 2 λεπτών· η ηχογράφηση σταματά.', 'assertive')
      stopRef.current()
    }, MAX_RECORDING_MS)
  }, [recorder, deviceId, announce, fail, onStarted])

  const stop = useCallback(async () => {
    const h = handle.current
    if (!h) return
    handle.current = null
    if (capTimer.current !== null) window.clearTimeout(capTimer.current)
    if (sampler.current !== null) window.clearInterval(sampler.current)
    sampler.current = null
    setLevel(null)
    setWarning(null)
    const stoppedAt = now()
    setStatus('transcribing')
    announce('Μετατροπή της ομιλίας σε κείμενο…')
    try {
      const audio = await h.stop()
      if (audio.size === 0) {
        const name = h.deviceLabel ? ` (μικρόφωνο: «${h.deviceLabel}»)` : ''
        fail(MSG_NO_AUDIO.replace('από το μικρόφωνο.', `από το μικρόφωνο${name}.`))
        return
      }
      abort.current = new AbortController()
      const result = await client.transcribe(audio, lang, abort.current.signal)
      const text = result.text.trim()
      metrics.add({
        kind: 'stt',
        engine: `whisper-local:${result.model}`,
        lang,
        at: new Date().toISOString(),
        text,
        words: countWords(text),
        latencyFromSpeechEndMs: null,
        latencyFromStopMs: Math.round(now() - stoppedAt),
        serverProcessingMs: result.processing_ms,
        audioDurationS: result.audio_duration_s,
      })
      setStatus('idle')
      if (text) {
        onFinalRef.current(text)
        announce(`Αναγνωρίστηκε: ${text}`)
      } else {
        fail('Δεν αναγνωρίστηκε ομιλία στην ηχογράφηση. Ελέγξτε το μικρόφωνο και δοκιμάστε ξανά.')
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') return
      fail(err instanceof SttServiceError ? err.message : `Η αναγνώριση απέτυχε: ${(err as Error).message}`)
    } finally {
      busy.current = false
      abort.current = null
    }
  }, [client, lang, announce, fail])

  useLayoutEffect(() => {
    stopRef.current = () => void stop()
  }, [stop])

  useEffect(
    () => () => {
      if (capTimer.current !== null) window.clearTimeout(capTimer.current)
      if (sampler.current !== null) window.clearInterval(sampler.current)
      handle.current?.cancel()
      abort.current?.abort()
    },
    [],
  )

  return {
    status,
    interim: '',
    error,
    device,
    level,
    warning,
    start: () => void start(),
    stop: () => void stop(),
    supported: Boolean(recorder),
  }
}
