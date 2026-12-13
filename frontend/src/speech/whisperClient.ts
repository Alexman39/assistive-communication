/** Client for the local speech API (backend/app/main.py). */

export interface WhisperResult {
  text: string
  language: string
  audio_duration_s: number
  processing_ms: number
  model: string
}

export interface WhisperHealth {
  status: string
  model: string
  loaded: boolean
}

export interface WhisperClient {
  health(): Promise<WhisperHealth>
  transcribe(audio: Blob, lang: string, signal?: AbortSignal): Promise<WhisperResult>
}

/** Error with a Greek, user-facing message. */
export class SttServiceError extends Error {
  readonly kind: 'unreachable' | 'server'
  constructor(kind: 'unreachable' | 'server', message: string) {
    super(message)
    this.kind = kind
  }
}

export const MSG_SERVER_DOWN =
  'Ο τοπικός διακομιστής αναγνώρισης (Whisper) δεν αποκρίνεται. Βεβαιωθείτε ότι εκτελείται και δοκιμάστε ξανά.'

export const MSG_NO_AUDIO =
  'Δεν καταγράφηκε ήχος από το μικρόφωνο. Ελέγξτε ότι είναι επιλεγμένο το σωστό μικρόφωνο (στις ρυθμίσεις του προγράμματος περιήγησης ή του συστήματος) και δοκιμάστε ξανά.'

const STATUS_MESSAGES: Record<number, string> = {
  400: MSG_NO_AUDIO,
  413: 'Η ηχογράφηση είναι πολύ μεγάλη. Δοκιμάστε μικρότερη ηχογράφηση.',
  415: 'Ο διακομιστής δεν μπόρεσε να διαβάσει τον ήχο της ηχογράφησης.',
  422: 'Η επιλεγμένη γλώσσα δεν υποστηρίζεται από τον τοπικό αναγνωριστή.',
}

function extension(type: string): string {
  if (type.includes('ogg')) return 'ogg'
  if (type.includes('mp4')) return 'm4a'
  if (type.includes('wav')) return 'wav'
  return 'webm'
}

export function createWhisperClient(baseUrl = '', fetchImpl: typeof fetch = (...a) => fetch(...a)): WhisperClient {
  const call = async (path: string, init?: RequestInit) => {
    let res: Response
    try {
      res = await fetchImpl(`${baseUrl}${path}`, init)
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err
      throw new SttServiceError('unreachable', MSG_SERVER_DOWN)
    }
    // The Vite dev proxy answers 502/504 when the backend is not running.
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      throw new SttServiceError('unreachable', MSG_SERVER_DOWN)
    }
    if (!res.ok) {
      throw new SttServiceError('server', STATUS_MESSAGES[res.status] ?? `Σφάλμα διακομιστή αναγνώρισης (${res.status}).`)
    }
    return res.json()
  }

  return {
    health: () => call('/api/health'),
    transcribe: (audio, lang, signal) => {
      const form = new FormData()
      form.append('audio', audio, `recording.${extension(audio.type)}`)
      form.append('language', lang)
      return call('/api/stt', { method: 'POST', body: form, signal })
    },
  }
}
