import { useCallback, useEffect, useRef, useState } from 'react'
import { chunkText } from '../speech/chunkText'
import { metrics, now } from '../speech/metrics'
import type { Announce } from './useAnnouncer'

export interface SpeakOptions {
  voiceURI?: string
  lang: string
  rate: number
}

export type SynthesisStatus = 'idle' | 'speaking' | 'paused'

/**
 * Browsers load voices asynchronously and some never fire `voiceschanged`
 * when there are none. After this long we treat an empty list as final,
 * so the "no voices" warning does not flash during normal loading.
 */
export const VOICE_LOAD_TIMEOUT_MS = 1500

/** Errors the browser raises when *we* cancel speech; not failures. */
const SELF_INFLICTED = new Set(['interrupted', 'canceled'])

export function useSpeechSynthesis(synth: SpeechSynthesis | null, announce: Announce) {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])
  const [voicesReady, setVoicesReady] = useState(false)
  const [status, setStatus] = useState<SynthesisStatus>('idle')
  const [progress, setProgress] = useState<{ index: number; total: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const session = useRef(0)
  // Records the in-flight session as 'stopped' if the user presses Stop.
  const stopRecorder = useRef<(() => void) | null>(null)

  useEffect(() => {
    if (!synth) return
    const load = () => {
      const list = synth.getVoices()
      setVoices(list)
      if (list.length > 0) setVoicesReady(true)
    }
    load()
    synth.addEventListener?.('voiceschanged', load)
    const timer = window.setTimeout(() => setVoicesReady(true), VOICE_LOAD_TIMEOUT_MS)
    return () => {
      window.clearTimeout(timer)
      synth.removeEventListener?.('voiceschanged', load)
      synth.cancel()
    }
  }, [synth])

  const speak = useCallback(
    (text: string, opts: SpeakOptions) => {
      if (!synth) return
      const chunks = chunkText(text)
      if (chunks.length === 0) {
        const msg = 'Πληκτρολογήστε κείμενο για εκφώνηση.'
        setError(msg)
        announce(msg, 'assertive')
        return
      }
      const id = ++session.current
      synth.cancel()
      setError(null)
      const voice = opts.voiceURI ? synth.getVoices().find((v) => v.voiceURI === opts.voiceURI) ?? null : null
      const requestedAt = now()
      let latency: number | null = null

      const record = (outcome: 'completed' | 'stopped' | 'error', err?: string) =>
        metrics.add({
          kind: 'tts',
          engine: 'web-speech-synthesis',
          lang: voice?.lang ?? opts.lang,
          voice: voice?.name ?? null,
          at: new Date().toISOString(),
          chars: text.length,
          chunks: chunks.length,
          latencyToStartMs: latency,
          outcome,
          error: err,
        })

      const finish = () => {
        setStatus('idle')
        setProgress(null)
      }

      const speakChunk = (i: number) => {
        const u = new SpeechSynthesisUtterance(chunks[i])
        u.lang = voice?.lang ?? opts.lang
        if (voice) u.voice = voice
        u.rate = opts.rate
        u.onstart = () => {
          if (session.current !== id) return
          if (i === 0) latency = Math.round(now() - requestedAt)
          setProgress({ index: i + 1, total: chunks.length })
        }
        u.onend = () => {
          if (session.current !== id) return
          if (i + 1 < chunks.length) speakChunk(i + 1)
          else {
            finish()
            record('completed')
            announce('Η εκφώνηση ολοκληρώθηκε.')
          }
        }
        u.onerror = (e) => {
          if (session.current !== id || SELF_INFLICTED.has(e.error)) return
          session.current++
          finish()
          record('error', e.error)
          const msg = `Η εκφώνηση απέτυχε (${e.error}). Δοκιμάστε άλλη φωνή.`
          setError(msg)
          announce(msg, 'assertive')
        }
        synth.speak(u)
      }

      setStatus('speaking')
      setProgress({ index: 0, total: chunks.length })
      announce('Η εκφώνηση ξεκίνησε.')
      stopRecorder.current = () => record('stopped')
      try {
        speakChunk(0)
      } catch (err) {
        session.current++
        finish()
        record('error', (err as Error).message)
        const msg = `Η εκφώνηση δεν ξεκίνησε: ${(err as Error).message}`
        setError(msg)
        announce(msg, 'assertive')
      }
    },
    [synth, announce],
  )

  const stop = useCallback(() => {
    if (!synth || status === 'idle') return
    session.current++
    synth.cancel()
    setStatus('idle')
    setProgress(null)
    stopRecorder.current?.()
    stopRecorder.current = null
    announce('Η εκφώνηση διακόπηκε.')
  }, [synth, status, announce])

  const pause = useCallback(() => {
    if (!synth || status !== 'speaking') return
    synth.pause()
    setStatus('paused')
    announce('Παύση εκφώνησης.')
  }, [synth, status, announce])

  const resume = useCallback(() => {
    if (!synth || status !== 'paused') return
    synth.resume()
    setStatus('speaking')
    announce('Συνέχιση εκφώνησης.')
  }, [synth, status, announce])

  return { voices, voicesReady, status, progress, error, speak, stop, pause, resume, supported: Boolean(synth) }
}
