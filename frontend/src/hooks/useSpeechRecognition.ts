import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { describeRecognitionError } from '../speech/recognitionErrors'
import { countWords, metrics, now } from '../speech/metrics'
import type { RecognitionConstructor, RecognitionLike, RecognitionResultEvent } from '../speech/types'
import type { Announce } from './useAnnouncer'

/** 'transcribing' is used by the record-then-transcribe (Whisper) engine only. */
export type RecognitionStatus = 'idle' | 'starting' | 'listening' | 'stopping' | 'transcribing'

/**
 * Consecutive recognition sessions that may end without any final result
 * (whether through a `no-speech` error or silently, as observed with
 * Chrome 159 on Linux) before we stop auto-restarting and tell the user.
 */
export const MAX_EMPTY_SESSIONS = 3

const MSG_NO_SPEECH =
  'Η αναγνώριση σταμάτησε επειδή δεν ανιχνεύθηκε ομιλία. Ελέγξτε το μικρόφωνο και πατήστε «Έναρξη» για να συνεχίσετε.'
const MSG_NO_TEXT =
  'Ανιχνεύθηκε ομιλία, αλλά η υπηρεσία αναγνώρισης του προγράμματος περιήγησης δεν επέστρεψε κείμενο. Επιλέξτε τον τοπικό αναγνωριστή (Whisper) ή δοκιμάστε άλλο πρόγραμμα περιήγησης.'

interface Options {
  Recognition: RecognitionConstructor | null
  lang: string
  announce: Announce
  onFinal: (text: string) => void
}

export function useSpeechRecognition({ Recognition, lang, announce, onFinal }: Options) {
  const [status, setStatus] = useState<RecognitionStatus>('idle')
  const [interim, setInterim] = useState('')
  const [error, setError] = useState<string | null>(null)

  const rec = useRef<RecognitionLike | null>(null)
  const wanted = useRef(false)
  /** Sessions in a row that ended without a final result. */
  const emptySessions = useRef(0)
  /** Per recognizer instance: did it deliver a final result? */
  const sessionHadResult = useRef(false)
  /** Since the user pressed Start: was speech detected, and was anything recognised? */
  const heardSpeech = useRef(false)
  const gotAnyResult = useRef(false)
  const speechEndAt = useRef<number | null>(null)
  const stopAt = useRef<number | null>(null)
  const lastError = useRef<string | null>(null)
  const onFinalRef = useRef(onFinal)
  const launchRef = useRef<() => void>(() => {})
  useLayoutEffect(() => {
    onFinalRef.current = onFinal
  })

  const handleResult = useCallback(
    (event: RecognitionResultEvent) => {
      let finalText = ''
      let interimText = ''
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i]
        const transcript = result[0]?.transcript ?? ''
        if (result.isFinal) finalText += transcript
        else interimText += transcript
      }
      setInterim(interimText)
      const text = finalText.trim()
      if (!text) return
      sessionHadResult.current = true
      gotAnyResult.current = true
      const t = now()
      metrics.add({
        kind: 'stt',
        engine: 'web-speech-api',
        lang,
        at: new Date().toISOString(),
        text,
        words: countWords(text),
        latencyFromSpeechEndMs: speechEndAt.current === null ? null : Math.round(t - speechEndAt.current),
        latencyFromStopMs: stopAt.current === null ? null : Math.round(t - stopAt.current),
      })
      speechEndAt.current = null
      onFinalRef.current(text)
      announce(`Αναγνωρίστηκε: ${text}`)
    },
    [announce, lang],
  )

  const launch = useCallback(() => {
    if (!Recognition) return
    const r = new Recognition()
    r.lang = lang
    r.continuous = true
    r.interimResults = true
    r.maxAlternatives = 1
    r.onstart = () => {
      setStatus('listening')
    }
    r.onresult = handleResult
    r.onspeechstart = () => {
      heardSpeech.current = true
    }
    r.onspeechend = () => {
      speechEndAt.current = now()
    }
    r.onerror = (e) => {
      lastError.current = e.error
      const info = describeRecognitionError(e.error)
      if (e.error === 'aborted' && !wanted.current) return
      if (info.fatal) {
        wanted.current = false
        setError(info.message)
        announce(info.message, 'assertive')
      }
      // Non-fatal errors (no-speech) are counted in onend as an empty session.
    }
    r.onend = () => {
      setInterim('')
      emptySessions.current = sessionHadResult.current ? 0 : emptySessions.current + 1
      if (wanted.current && emptySessions.current < MAX_EMPTY_SESSIONS) {
        launchRef.current()
        return
      }
      const gaveUp = wanted.current
      wanted.current = false
      rec.current = null
      stopAt.current = null
      setStatus('idle')
      const fatalError = lastError.current && lastError.current !== 'aborted' && lastError.current !== 'no-speech'
      let msg: string | null = null
      if (fatalError) msg = null // already reported by onerror
      else if (heardSpeech.current && !gotAnyResult.current) msg = MSG_NO_TEXT
      else if (gaveUp) msg = MSG_NO_SPEECH
      if (msg) {
        setError(msg)
        announce(msg, 'assertive')
      } else if (!fatalError) {
        announce('Η αναγνώριση σταμάτησε.')
      }
    }
    rec.current = r
    sessionHadResult.current = false
    try {
      r.start()
    } catch (err) {
      wanted.current = false
      rec.current = null
      setStatus('idle')
      const msg = `Δεν ήταν δυνατή η έναρξη της αναγνώρισης: ${(err as Error).message}`
      setError(msg)
      announce(msg, 'assertive')
    }
  }, [Recognition, lang, handleResult, announce])

  useLayoutEffect(() => {
    launchRef.current = launch
  }, [launch])

  const start = useCallback(() => {
    if (!Recognition || wanted.current) return
    wanted.current = true
    emptySessions.current = 0
    heardSpeech.current = false
    gotAnyResult.current = false
    lastError.current = null
    stopAt.current = null
    speechEndAt.current = null
    setError(null)
    setStatus('starting')
    announce('Η αναγνώριση ξεκίνησε. Μιλήστε τώρα.')
    launch()
  }, [Recognition, launch, announce])

  const stop = useCallback(() => {
    if (!rec.current) return
    wanted.current = false
    stopAt.current = now()
    setStatus('stopping')
    rec.current.stop()
  }, [])

  useEffect(
    () => () => {
      wanted.current = false
      rec.current?.abort()
    },
    [],
  )

  return { status, interim, error, start, stop, supported: Boolean(Recognition) }
}
