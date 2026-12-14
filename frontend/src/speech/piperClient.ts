/**
 * Client for the local Piper text-to-speech API (backend/app/synthesizer.py).
 * Text goes only to the local server; audio comes back as WAV and is played in the page.
 */

export interface PiperVoiceInfo {
  id: string
  /** BCP-47, e.g. "el-GR". */
  language: string
  quality: string
}

export interface PiperClient {
  voices(): Promise<PiperVoiceInfo[]>
  synthesize(text: string, lang: string, rate: number, signal?: AbortSignal): Promise<Blob>
}

/** The part of HTMLAudioElement the app uses (lets tests substitute a fake). */
export interface AudioLike {
  src: string
  play(): Promise<void>
  pause(): void
  onended: ((ev: Event) => void) | null
  onerror: ((ev: Event | string) => void) | null
}

export class TtsServiceError extends Error {}

export const MSG_TTS_DOWN = 'Ο τοπικός διακομιστής φωνής δεν αποκρίνεται. Βεβαιωθείτε ότι εκτελείται και δοκιμάστε ξανά.'

const STATUS_MESSAGES: Record<number, string> = {
  404: 'Δεν υπάρχει τοπική φωνή για αυτή τη γλώσσα.',
  413: 'Το κείμενο είναι πολύ μεγάλο για εκφώνηση με μία φορά (έως 3.000 χαρακτήρες).',
  503: 'Η τοπική φωνή δεν είναι εγκατεστημένη στον διακομιστή.',
}

export const primaryLanguage = (tag: string) => tag.toLowerCase().replace('_', '-').split('-')[0]

export function createPiperClient(baseUrl = '', fetchImpl: typeof fetch = (...a) => fetch(...a)): PiperClient {
  const call = async (path: string, init?: RequestInit) => {
    let res: Response
    try {
      res = await fetchImpl(`${baseUrl}${path}`, init)
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') throw err
      throw new TtsServiceError(MSG_TTS_DOWN)
    }
    // 502/504: the dev/preview proxy could not reach the server.
    if (res.status === 502 || res.status === 504) throw new TtsServiceError(MSG_TTS_DOWN)
    if (!res.ok) throw new TtsServiceError(STATUS_MESSAGES[res.status] ?? `Η εκφώνηση απέτυχε (${res.status}).`)
    return res
  }
  return {
    async voices() {
      const body = (await (await call('/api/tts/voices')).json()) as { voices?: PiperVoiceInfo[] }
      return body.voices ?? []
    },
    async synthesize(text, lang, rate, signal) {
      const res = await call('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, language: lang, rate }),
        signal,
      })
      return res.blob()
    },
  }
}
