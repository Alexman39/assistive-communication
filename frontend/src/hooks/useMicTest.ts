import { useCallback, useEffect, useRef, useState } from 'react'
import { SOUND_THRESHOLD, type RecorderFactory, type RecordingHandle } from '../speech/recorder'
import type { Announce } from './useAnnouncer'
import { MSG_FALLBACK_MIC, microphoneError } from './useWhisperRecognition'

export const MIC_TEST_MS = 3000
const SAMPLE_MS = 100

export interface MicTestResult {
  heard: boolean
  message: string
  /** Object URL of the test recording, for playback; null when nothing was captured. */
  url: string | null
}

/**
 * "Δοκιμή μικροφωνίου": records a few seconds, measures the level, and offers playback.
 * The outcome is announced, so the check does not depend on seeing the level meter.
 * Nothing is uploaded or stored; the recording lives only in this tab until the next test.
 */
export function useMicTest({
  recorder,
  deviceId,
  announce,
  onStarted,
}: {
  recorder: RecorderFactory | null
  deviceId: string
  announce: Announce
  onStarted?: () => void
}) {
  const [status, setStatus] = useState<'idle' | 'testing'>('idle')
  const [level, setLevel] = useState<number | null>(null)
  const [result, setResult] = useState<MicTestResult | null>(null)
  const handle = useRef<RecordingHandle | null>(null)
  const timers = useRef<number[]>([])
  const url = useRef<string | null>(null)

  const clearTimers = () => {
    timers.current.forEach((t) => {
      window.clearInterval(t)
      window.clearTimeout(t)
    })
    timers.current = []
  }
  const revoke = () => {
    if (url.current) URL.revokeObjectURL(url.current)
    url.current = null
  }

  const run = useCallback(async () => {
    if (!recorder || handle.current) return
    revoke()
    setResult(null)
    setStatus('testing')
    let h: RecordingHandle
    try {
      h = await recorder.start({ deviceId })
    } catch (err) {
      const message = microphoneError(err)
      setStatus('idle')
      setResult({ heard: false, message, url: null })
      announce(message, 'assertive')
      return
    }
    handle.current = h
    onStarted?.()
    if (h.usedFallback) announce(MSG_FALLBACK_MIC, 'assertive')
    announce('Δοκιμή μικροφωνίου: μιλήστε για 3 δευτερόλεπτα.')

    let peak: number | null = null
    timers.current.push(
      window.setInterval(() => {
        const l = h.level()
        if (l === null) return
        peak = Math.max(peak ?? 0, l)
        setLevel(l)
      }, SAMPLE_MS),
    )
    timers.current.push(
      window.setTimeout(async () => {
        clearTimers()
        handle.current = null
        const audio = await h.stop()
        const name = h.deviceLabel ? ` «${h.deviceLabel}»` : ''
        // Unknown level (no Web Audio): judge by whether any audio was captured at all.
        const heard = audio.size > 0 && (peak === null || peak >= SOUND_THRESHOLD)
        let message: string
        if (heard) {
          url.current = URL.createObjectURL(audio)
          message =
            peak === null
              ? `Η δοκιμή ηχογραφήθηκε από το μικρόφωνο${name}. Ακούστε την αναπαραγωγή για να βεβαιωθείτε ότι ακούγεστε.`
              : `Ο ήχος ανιχνεύθηκε από το μικρόφωνο${name}. Μπορείτε να ακούσετε τη δοκιμή παρακάτω.`
        } else {
          message = `Δεν ανιχνεύθηκε ήχος από το μικρόφωνο${name}. Ελέγξτε ότι δεν είναι σε σίγαση και ότι έχετε επιλέξει το σωστό μικρόφωνο.`
        }
        setLevel(null)
        setStatus('idle')
        setResult({ heard, message, url: url.current })
        announce(message, heard ? 'polite' : 'assertive')
      }, MIC_TEST_MS),
    )
  }, [recorder, deviceId, announce, onStarted])

  useEffect(
    () => () => {
      clearTimers()
      handle.current?.cancel()
      revoke()
    },
    [],
  )

  return { status, level, result, run: () => void run() }
}
