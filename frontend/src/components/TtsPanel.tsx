import { forwardRef, useId, useState } from 'react'
import type { SynthesisStatus } from '../hooks/useSpeechSynthesis'
import { sortVoices } from '../speech/voices'

export type TtsEngineChoice = 'piper' | 'system'
/** checking: asking the server · active: Piper will speak · no-lang: no Piper voice for this language · down: server unreachable */
export type PiperState = 'checking' | 'active' | 'no-lang' | 'down'

interface Props {
  engine: TtsEngineChoice
  piperState: PiperState
  piperVoiceId: string | null
  onEngineChange: (e: TtsEngineChoice) => void
  supported: boolean
  voices: SpeechSynthesisVoice[]
  voicesReady: boolean
  lang: string
  /** Human-readable name of `lang`, e.g. "Ελληνικά". */
  langLabel: string
  /** Show Linux-specific setup help (Chrome needs --enable-speech-dispatcher). */
  isLinux: boolean
  voiceURI: string
  rate: number
  text: string
  status: SynthesisStatus
  progress: { index: number; total: number } | null
  error: string | null
  canRepeat: boolean
  onTextChange: (t: string) => void
  onVoiceChange: (uri: string) => void
  onRateChange: (r: number) => void
  onSpeak: () => void
  onRepeat: () => void
  onPause: () => void
  onResume: () => void
  onStop: () => void
}

export const TtsPanel = forwardRef<HTMLTextAreaElement, Props>(function TtsPanel(p, textRef) {
  const textId = useId()
  const voiceId = useId()
  const rateId = useId()
  const showAllId = useId()
  const [showAll, setShowAll] = useState(false)
  const { preferred, others } = sortVoices(p.voices, p.lang)
  const busy = p.status !== 'idle'
  const piper = p.engine === 'piper' && p.piperState === 'active'
  const systemUsed = !piper
  // Some platforms expose thousands of voices (espeak-ng variants on Linux: 14,805 measured),
  // so other languages are listed only on request. A chosen voice is always kept visible.
  const selectedOther = others.find((v) => v.voiceURI === p.voiceURI)
  const visibleOthers = showAll ? others : selectedOther ? [selectedOther] : []
  const linuxHint = p.isLinux && (
    <>
      {' '}
      Σε Linux: εγκαταστήστε τα <code>speech-dispatcher</code> και <code>espeak-ng</code> και ανοίξτε το Chrome με την
      παράμετρο <code>--enable-speech-dispatcher</code>.
    </>
  )

  return (
    <section aria-labelledby="tts-heading" className="panel">
      <h2 id="tts-heading">2. Κείμενο σε ομιλία</h2>

      <fieldset disabled={busy} className="engine-choice">
        <legend>Μηχανή εκφώνησης</legend>
        <label className="inline-choice">
          <input type="radio" name="tts-engine" checked={p.engine === 'piper'} onChange={() => p.onEngineChange('piper')} />{' '}
          Ελληνική φωνή Piper (τοπικά, στον υπολογιστή)
        </label>
        <label className="inline-choice">
          <input type="radio" name="tts-engine" checked={p.engine === 'system'} onChange={() => p.onEngineChange('system')} />{' '}
          Φωνές συστήματος
        </label>
      </fieldset>
      {piper && (
        <p className="note" data-testid="piper-active">
          Φωνή: {p.piperVoiceId}. Η σύνθεση γίνεται τοπικά· το κείμενο δεν αποστέλλεται σε τρίτους.
        </p>
      )}
      {p.engine === 'piper' && p.piperState === 'down' && (
        <p className="notice notice--warn" data-testid="piper-unavailable">
          Ο τοπικός διακομιστής φωνής δεν αποκρίνεται, οπότε χρησιμοποιούνται οι φωνές του συστήματος. Εκκινήστε τον με
          την εντολή <code>./dev.sh</code>.
        </p>
      )}
      {p.engine === 'piper' && p.piperState === 'no-lang' && (
        <p className="notice notice--warn" data-testid="piper-unavailable">
          Δεν υπάρχει τοπική φωνή Piper για τη γλώσσα «{p.langLabel}», οπότε χρησιμοποιούνται οι φωνές του συστήματος.
        </p>
      )}

      {systemUsed && !p.supported && (
        <p className="notice notice--error">Αυτό το πρόγραμμα περιήγησης δεν υποστηρίζει σύνθεση ομιλίας.</p>
      )}
      {systemUsed && p.supported && p.voicesReady && p.voices.length === 0 && (
        <p className="notice notice--warn" data-testid="no-voices">
          Το πρόγραμμα περιήγησης δεν βρήκε καμία φωνή σύνθεσης ομιλίας σε αυτή τη συσκευή, οπότε η εκφώνηση δεν θα
          ακούγεται. Εγκαταστήστε φωνές από τις ρυθμίσεις ομιλίας του λειτουργικού συστήματος.{linuxHint}
        </p>
      )}
      {systemUsed && p.supported && p.voices.length > 0 && preferred.length === 0 && (
        <p className="notice notice--warn" data-testid="no-lang-voice">
          Δεν βρέθηκε εγκατεστημένη φωνή για τη γλώσσα «{p.langLabel}». Η εκφώνηση με φωνή άλλης γλώσσας μπορεί να είναι
          ακατανόητη. Εγκαταστήστε φωνή από τις ρυθμίσεις ομιλίας του λειτουργικού συστήματος.{linuxHint}
        </p>
      )}

      <label htmlFor={textId}>Κείμενο προς εκφώνηση</label>
      <textarea
        id={textId}
        ref={textRef}
        className="big-text"
        rows={5}
        value={p.text}
        onChange={(e) => p.onTextChange(e.target.value)}
      />

      <div className="field-row">
        {systemUsed && (
        <div>
          <label htmlFor={voiceId}>Φωνή</label>
          <select id={voiceId} value={p.voiceURI} onChange={(e) => p.onVoiceChange(e.target.value)} disabled={!p.supported}>
            <option value="">Αυτόματη επιλογή</option>
            {preferred.length > 0 && (
              <optgroup label={`Φωνές: ${p.langLabel}`}>
                {preferred.map((v) => (
                  <option key={v.voiceURI} value={v.voiceURI}>
                    {v.name} ({v.lang}){v.localService ? '' : ' — διαδικτυακή'}
                  </option>
                ))}
              </optgroup>
            )}
            {visibleOthers.length > 0 && (
              <optgroup label="Άλλες γλώσσες">
                {visibleOthers.map((v) => (
                  <option key={v.voiceURI} value={v.voiceURI}>
                    {v.name} ({v.lang})
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          {others.length > 0 && (
            <label htmlFor={showAllId} className="inline-choice">
              <input
                id={showAllId}
                type="checkbox"
                checked={showAll}
                onChange={(e) => setShowAll(e.target.checked)}
                disabled={!p.supported}
              />{' '}
              Εμφάνιση φωνών άλλων γλωσσών ({others.length})
            </label>
          )}
        </div>
        )}
        <div>
          <label htmlFor={rateId}>Ταχύτητα: {p.rate.toFixed(1)}×</label>
          <input
            id={rateId}
            type="range"
            min={0.5}
            max={2}
            step={0.1}
            value={p.rate}
            aria-valuetext={`${p.rate.toFixed(1)} φορές`}
            onChange={(e) => p.onRateChange(Number(e.target.value))}
          />
        </div>
      </div>

      <div className="controls">
        <button type="button" className="btn btn--primary" onClick={p.onSpeak} disabled={!piper && !p.supported}>
          <span aria-hidden="true">▶ </span>Αναπαραγωγή
        </button>
        {p.status === 'paused' ? (
          <button type="button" className="btn" onClick={p.onResume}>
            Συνέχιση
          </button>
        ) : (
          <button type="button" className="btn" onClick={p.onPause} disabled={p.status !== 'speaking'}>
            Παύση
          </button>
        )}
        <button type="button" className="btn" onClick={p.onStop} disabled={!busy}>
          <span aria-hidden="true">■ </span>Διακοπή
        </button>
        <button type="button" className="btn" onClick={p.onRepeat} disabled={!p.canRepeat || (!piper && !p.supported)}>
          <span aria-hidden="true">↻ </span>Επανάληψη τελευταίας
        </button>
      </div>

      <p className="recording-state" data-testid="tts-state">
        Κατάσταση εκφώνησης:{' '}
        <strong>
          {p.status === 'idle' && 'Ανενεργή'}
          {p.status === 'paused' && 'Σε παύση'}
          {p.status === 'speaking' &&
            (p.progress && p.progress.index > 0
              ? `Εκφώνηση τμήματος ${p.progress.index} από ${p.progress.total}`
              : 'Προετοιμασία…')}
        </strong>
      </p>

      {p.error && <p className="notice notice--error">{p.error}</p>}
    </section>
  )
})
