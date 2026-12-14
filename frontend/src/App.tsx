import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MetricsPanel } from './components/MetricsPanel'
import { MicCheck } from './components/MicCheck'
import { SttPanel } from './components/SttPanel'
import { TtsPanel, type PiperState, type TtsEngineChoice } from './components/TtsPanel'
import { useAnnouncer } from './hooks/useAnnouncer'
import { useMicDevices } from './hooks/useMicDevices'
import { useMicTest } from './hooks/useMicTest'
import { usePiperSynthesis } from './hooks/usePiperSynthesis'
import { useSpeechRecognition } from './hooks/useSpeechRecognition'
import { useSpeechSynthesis } from './hooks/useSpeechSynthesis'
import { useWhisperRecognition } from './hooks/useWhisperRecognition'
import { detectSupport, type SpeechSupport } from './speech/support'
import { primaryLanguage, type PiperVoiceInfo } from './speech/piperClient'
import { pickVoice } from './speech/voices'

type TextSize = 'normal' | 'large' | 'xlarge'
export type SttEngineChoice = 'whisper' | 'browser'
export type WhisperHealthState = { state: 'checking' | 'ok' | 'down'; model?: string }

const LANGUAGES = [
  { code: 'el-GR', label: 'Ελληνικά' },
  { code: 'en-US', label: 'Αγγλικά (ΗΠΑ)' },
] as const

function usePersistentState<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key)
      return raw === null ? initial : (JSON.parse(raw) as T)
    } catch {
      return initial
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value))
    } catch {
      /* storage unavailable: preference simply isn't remembered */
    }
  }, [key, value])
  return [value, setValue] as const
}

export default function App({ support: injected }: { support?: SpeechSupport }) {
  const support = useMemo(() => injected ?? detectSupport(), [injected])
  const { polite, assertive, announce } = useAnnouncer()
  const isLinux = useMemo(() => /Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent), [])

  // Preferences only (no personal data, no audio).
  const [lang, setLang] = usePersistentState('pref.lang', 'el-GR')
  const [textSize, setTextSize] = usePersistentState<TextSize>('pref.textSize', 'normal')
  const [rate, setRate] = usePersistentState('pref.rate', 1)
  const [voiceURI, setVoiceURI] = usePersistentState('pref.voice', '')
  const [engine, setEngine] = usePersistentState<SttEngineChoice>('pref.sttEngine', 'whisper')
  const [ttsEngine, setTtsEngine] = usePersistentState<TtsEngineChoice>('pref.ttsEngine', 'piper')
  /** null while the server is being asked; [] if it has none or is unreachable. */
  const [piperVoices, setPiperVoices] = useState<PiperVoiceInfo[] | null>(null)
  const [piperDown, setPiperDown] = useState(false)
  const [micId, setMicId] = usePersistentState('pref.micDeviceId', '')
  const [whisperHealth, setWhisperHealth] = useState<WhisperHealthState>({ state: 'checking' })

  const [transcript, setTranscript] = useState('')
  const [ttsText, setTtsText] = useState('Γεια σας! Αυτή είναι μια δοκιμή σύνθεσης ομιλίας στα ελληνικά.')
  const [lastSpoken, setLastSpoken] = useState<string | null>(null)
  const ttsTextRef = useRef<HTMLTextAreaElement>(null)

  const appendFinal = useCallback((text: string) => {
    setTranscript((prev) => (prev && !/\s$/.test(prev) ? `${prev} ${text}` : prev + text))
  }, [])

  const mics = useMicDevices(support.recorder)
  // A saved microphone that is not plugged in now falls back to the system default.
  const activeMic = mics.devices.some((d) => d.deviceId === micId) ? micId : ''
  const refreshMics = mics.refresh
  const onMicOpened = useCallback(() => void refreshMics(), [refreshMics])

  const browserStt = useSpeechRecognition({ Recognition: support.recognition, lang, announce, onFinal: appendFinal })
  const whisperStt = useWhisperRecognition({
    recorder: support.recorder,
    client: support.whisper,
    lang,
    deviceId: activeMic,
    announce,
    onFinal: appendFinal,
    onStarted: onMicOpened,
  })
  const micTest = useMicTest({ recorder: support.recorder, deviceId: activeMic, announce, onStarted: onMicOpened })
  const stt = engine === 'whisper' ? whisperStt : browserStt
  const sttBusy = browserStt.status !== 'idle' || whisperStt.status !== 'idle' || micTest.status !== 'idle'

  // Initial state is 'checking'; user-triggered re-checks set it in their handlers.
  const probeWhisper = useCallback(async () => {
    try {
      const h = await support.whisper.health()
      setWhisperHealth({ state: 'ok', model: h.model })
    } catch {
      setWhisperHealth({ state: 'down' })
    }
  }, [support])

  const checkWhisper = () => {
    setWhisperHealth({ state: 'checking' })
    void probeWhisper()
  }

  useEffect(() => {
    // State is only set after the awaited network call (async), so this cannot cascade renders.
    // eslint-disable-next-line react/set-state-in-effect
    if (engine === 'whisper') void probeWhisper()
  }, [engine, probeWhisper])
  const tts = useSpeechSynthesis(support.synthesis, announce)
  const piperTts = usePiperSynthesis({ client: support.piper, createAudio: support.createAudio, announce })

  useEffect(() => {
    let live = true
    support.piper.voices().then(
      (v) => live && setPiperVoices(v),
      () => {
        if (!live) return
        setPiperVoices([])
        setPiperDown(true)
      },
    )
    return () => {
      live = false
    }
  }, [support])

  const piperVoice = piperVoices?.find((v) => primaryLanguage(v.language) === primaryLanguage(lang)) ?? null
  const piperState: PiperState =
    piperVoices === null ? 'checking' : piperDown ? 'down' : piperVoice ? 'active' : 'no-lang'
  const usePiper = ttsEngine === 'piper' && piperVoice !== null && !piperDown
  const activeTts = usePiper ? piperTts : tts

  const changeTtsEngine = (e: TtsEngineChoice) => {
    tts.stop()
    piperTts.stop()
    setTtsEngine(e)
  }

  useEffect(() => {
    document.documentElement.dataset.textSize = textSize
  }, [textSize])

  const speak = (text: string) => {
    setLastSpoken(text)
    if (usePiper && piperVoice) {
      piperTts.speak(text, { lang, rate, voiceId: piperVoice.id })
      return
    }
    const voice = pickVoice(tts.voices, lang, voiceURI || undefined)
    tts.speak(text, { voiceURI: voice?.voiceURI, lang, rate })
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(transcript)
      announce('Το κείμενο αντιγράφηκε στο πρόχειρο.')
    } catch {
      announce('Η αντιγραφή δεν είναι διαθέσιμη. Επιλέξτε το κείμενο και πατήστε Ctrl+C.', 'assertive')
    }
  }

  const download = () => {
    const url = URL.createObjectURL(new Blob([transcript], { type: 'text/plain;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'apomagnitofonisi.txt'
    a.click()
    URL.revokeObjectURL(url)
    announce('Η λήψη του αρχείου ξεκίνησε.')
  }

  return (
    <>
      <a className="skip-link" href="#main">
        Μετάβαση στο κύριο περιεχόμενο
      </a>
      <header className="site-header">
        <h1>Βοηθός επικοινωνίας: ομιλία ↔ κείμενο</h1>
        <p className="note">Πρωτότυπο πτυχιακής εργασίας — Πάνος Γαλακτίδης</p>
      </header>

      <main id="main" tabIndex={-1}>
        <section aria-labelledby="settings-heading" className="panel panel--compact">
          <h2 id="settings-heading" className="visually-hidden">
            Ρυθμίσεις
          </h2>
          <div className="field-row">
            <div>
              <label htmlFor="lang">Γλώσσα ομιλίας</label>
              <select id="lang" value={lang} onChange={(e) => setLang(e.target.value)} disabled={sttBusy}>
                {LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label}
                  </option>
                ))}
              </select>
            </div>
            <fieldset disabled={sttBusy}>
              <legend>Αναγνώριση ομιλίας</legend>
              <label className="inline-choice">
                <input
                  type="radio"
                  name="stt-engine"
                  value="whisper"
                  checked={engine === 'whisper'}
                  onChange={() => {
                    setWhisperHealth({ state: 'checking' })
                    setEngine('whisper')
                  }}
                />{' '}
                Τοπικό Whisper (στον υπολογιστή)
              </label>
              <label className="inline-choice">
                <input
                  type="radio"
                  name="stt-engine"
                  value="browser"
                  checked={engine === 'browser'}
                  onChange={() => setEngine('browser')}
                />{' '}
                Πρόγραμμα περιήγησης
              </label>
            </fieldset>
            <fieldset>
              <legend>Μέγεθος κειμένου</legend>
              {(
                [
                  ['normal', 'Κανονικό'],
                  ['large', 'Μεγάλο'],
                  ['xlarge', 'Πολύ μεγάλο'],
                ] as const
              ).map(([value, label]) => (
                <label key={value} className="inline-choice">
                  <input
                    type="radio"
                    name="text-size"
                    value={value}
                    checked={textSize === value}
                    onChange={() => setTextSize(value)}
                  />{' '}
                  {label}
                </label>
              ))}
            </fieldset>
          </div>
        </section>

        <div role="status" aria-live="polite" aria-atomic="true" className="status" data-testid="status">
          {polite}
        </div>
        <div role="alert" aria-live="assertive" aria-atomic="true" className="visually-hidden" data-testid="alert">
          {assertive}
        </div>

        <SttPanel
          engine={engine}
          whisperHealth={whisperHealth}
          onRetryWhisper={checkWhisper}
          supported={stt.supported}
          secureContext={support.secureContext}
          status={stt.status}
          interim={stt.interim}
          device={engine === 'whisper' ? whisperStt.device : undefined}
          warning={engine === 'whisper' ? whisperStt.warning : null}
          startBlocked={micTest.status !== 'idle'}
          micCheck={
            engine === 'whisper' && support.recorder ? (
              <MicCheck
                devices={mics.devices}
                value={activeMic}
                onChange={setMicId}
                busy={sttBusy}
                testing={micTest.status === 'testing'}
                onTest={micTest.run}
                level={micTest.status === 'testing' ? micTest.level : whisperStt.level}
                result={micTest.result}
              />
            ) : null
          }
          error={stt.error}
          transcript={transcript}
          onTranscriptChange={setTranscript}
          onStart={stt.start}
          onStop={stt.stop}
          onSpeakTranscript={() => speak(transcript)}
          onSendToTts={() => {
            setTtsText(transcript)
            ttsTextRef.current?.focus()
            announce('Το κείμενο μεταφέρθηκε στο πεδίο εκφώνησης.')
          }}
          onCopy={copy}
          onDownload={download}
          onClear={() => {
            setTranscript('')
            announce('Το κείμενο διαγράφηκε.')
          }}
        />

        <TtsPanel
          ref={ttsTextRef}
          engine={ttsEngine}
          piperState={piperState}
          piperVoiceId={piperVoice?.id ?? null}
          onEngineChange={changeTtsEngine}
          supported={tts.supported}
          voices={tts.voices}
          voicesReady={tts.voicesReady}
          lang={lang}
          langLabel={LANGUAGES.find((l) => l.code === lang)?.label ?? lang}
          isLinux={isLinux}
          voiceURI={voiceURI}
          rate={rate}
          text={ttsText}
          status={activeTts.status}
          progress={usePiper ? null : tts.progress}
          error={activeTts.error}
          canRepeat={lastSpoken !== null}
          onTextChange={setTtsText}
          onVoiceChange={setVoiceURI}
          onRateChange={setRate}
          onSpeak={() => speak(ttsText)}
          onRepeat={() => lastSpoken && speak(lastSpoken)}
          onPause={activeTts.pause}
          onResume={activeTts.resume}
          onStop={activeTts.stop}
        />

        <MetricsPanel />
      </main>

      <footer className="site-footer note">
        Η εφαρμογή δεν αποθηκεύει ήχο ούτε κείμενο. Αποθηκεύονται τοπικά μόνο οι ρυθμίσεις εμφάνισης και φωνής. Το
        πρωτότυπο δεν έχει πιστοποιηθεί ως συμβατό με το WCAG 2.2.
      </footer>
    </>
  )
}
