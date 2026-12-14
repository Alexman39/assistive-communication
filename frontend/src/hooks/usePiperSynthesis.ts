import { useCallback, useEffect, useRef, useState } from 'react'
import { metrics, now } from '../speech/metrics'
import { TtsServiceError, type AudioLike, type PiperClient } from '../speech/piperClient'
import type { Announce } from './useAnnouncer'
import type { SynthesisStatus } from './useSpeechSynthesis'

/**
 * Speaks text with the local Piper voice: request WAV from the server, then play it.
 * Status mirrors the system-voice hook ('speaking' covers preparation too, with
 * progress null so the panel shows «Προετοιμασία…»), so the panel serves both engines.
 */
export function usePiperSynthesis({
  client,
  createAudio,
  announce,
}: {
  client: PiperClient
  createAudio: (src: string) => AudioLike
  announce: Announce
}) {
  const [status, setStatus] = useState<SynthesisStatus>('idle')
  const [error, setError] = useState<string | null>(null)
  const audio = useRef<AudioLike | null>(null)
  const url = useRef<string | null>(null)
  const abort = useRef<AbortController | null>(null)

  const release = useCallback(() => {
    if (audio.current) {
      audio.current.onended = null
      audio.current.onerror = null
      audio.current.pause()
    }
    audio.current = null
    if (url.current) URL.revokeObjectURL(url.current)
    url.current = null
  }, [])

  const stop = useCallback(() => {
    const wasActive = abort.current !== null || audio.current !== null
    abort.current?.abort()
    abort.current = null
    release()
    setStatus('idle')
    if (wasActive) announce('Η εκφώνηση διακόπηκε.')
  }, [announce, release])

  const speak = useCallback(
    async (text: string, opts: { lang: string; rate: number; voiceId: string }) => {
      if (!text.trim()) return
      abort.current?.abort()
      release()
      setError(null)
      setStatus('speaking')
      const controller = new AbortController()
      abort.current = controller
      const startedAt = now()
      const log = (outcome: 'completed' | 'stopped' | 'error', latency: number | null, err?: string) =>
        metrics.add({
          kind: 'tts',
          engine: `piper:${opts.voiceId}`,
          lang: opts.lang,
          voice: opts.voiceId,
          at: new Date().toISOString(),
          chars: text.length,
          chunks: 1,
          latencyToStartMs: latency,
          outcome,
          error: err,
        })
      try {
        const blob = await client.synthesize(text, opts.lang, opts.rate, controller.signal)
        if (abort.current !== controller) return
        abort.current = null
        url.current = URL.createObjectURL(blob)
        const a = createAudio(url.current)
        audio.current = a
        const latency = Math.round(now() - startedAt)
        a.onended = () => {
          release()
          setStatus('idle')
          announce('Η εκφώνηση ολοκληρώθηκε.')
          log('completed', latency)
        }
        a.onerror = () => {
          release()
          const msg = 'Η αναπαραγωγή της φωνής απέτυχε.'
          setError(msg)
          setStatus('idle')
          announce(msg, 'assertive')
          log('error', latency, 'playback')
        }
        await a.play()
        announce('Η εκφώνηση ξεκίνησε.')
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') {
          log('stopped', null)
          return
        }
        if (abort.current === controller) abort.current = null
        release()
        const msg = err instanceof TtsServiceError ? err.message : `Η εκφώνηση απέτυχε: ${(err as Error).message}`
        setError(msg)
        setStatus('idle')
        announce(msg, 'assertive')
        log('error', null, msg)
      }
    },
    [client, createAudio, announce, release],
  )

  const pause = useCallback(() => {
    if (!audio.current) return
    audio.current.pause()
    setStatus('paused')
    announce('Παύση εκφώνησης.')
  }, [announce])

  const resume = useCallback(() => {
    if (!audio.current) return
    void audio.current.play()
    setStatus('speaking')
    announce('Συνέχιση εκφώνησης.')
  }, [announce])

  useEffect(
    () => () => {
      abort.current?.abort()
      release()
    },
    [release],
  )

  return { status, error, speak: (t: string, o: { lang: string; rate: number; voiceId: string }) => void speak(t, o), stop, pause, resume }
}
