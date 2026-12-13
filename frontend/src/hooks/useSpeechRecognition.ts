import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { describeRecognitionError } from '../speech/recognitionErrors'
import { countWords, metrics, now } from '../speech/metrics'
import type { RecognitionConstructor, RecognitionLike, RecognitionResultEvent } from '../speech/types'
import type { Announce } from './useAnnouncer'

export type RecognitionStatus = 'idle' | 'starting' | 'listening' | 'stopping'

/** Consecutive silent auto-restarts allowed before we stop and tell the user. */
export const MAX_SILENT_RESTARTS = 3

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
  const silentRestarts = useRef(0)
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
      silentRestarts.current = 0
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
      } else {
        silentRestarts.current += 1
      }
    }
    r.onend = () => {
      setInterim('')
      const restart = wanted.current && silentRestarts.current < MAX_SILENT_RESTARTS
      if (restart) {
        launchRef.current()
        return
      }
      const silentTimeout = wanted.current
      wanted.current = false
      rec.current = null
      stopAt.current = null
      setStatus('idle')
      if (silentTimeout) {
        const msg = 'Η αναγνώριση σταμάτησε επειδή δεν ανιχνεύθηκε ομιλία. Πατήστε «Έναρξη» για να συνεχίσετε.'
        setError(msg)
        announce(msg, 'assertive')
      } else if (!lastError.current || lastError.current === 'aborted') {
        announce('Η αναγνώριση σταμάτησε.')
      }
    }
    rec.current = r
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
    silentRestarts.current = 0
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
