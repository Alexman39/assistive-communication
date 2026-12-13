import { forwardRef, useId } from 'react'
import type { SynthesisStatus } from '../hooks/useSpeechSynthesis'
import { sortVoices } from '../speech/voices'

interface Props {
  supported: boolean
  voices: SpeechSynthesisVoice[]
  lang: string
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
  const { preferred, others } = sortVoices(p.voices, p.lang)
  const busy = p.status !== 'idle'

  return (
    <section aria-labelledby="tts-heading" className="panel">
      <h2 id="tts-heading">2. Κείμενο σε ομιλία</h2>

      {!p.supported && (
        <p className="notice notice--error">Αυτό το πρόγραμμα περιήγησης δεν υποστηρίζει σύνθεση ομιλίας.</p>
      )}
      {p.supported && p.voices.length > 0 && preferred.length === 0 && (
        <p className="notice notice--warn" data-testid="no-greek-voice">
          Δεν βρέθηκε εγκατεστημένη ελληνική φωνή σε αυτή τη συσκευή. Η εκφώνηση ελληνικού κειμένου με άλλη φωνή μπορεί
          να είναι ακατανόητη. Εγκαταστήστε ελληνική φωνή από τις ρυθμίσεις ομιλίας του λειτουργικού συστήματος.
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
        <div>
          <label htmlFor={voiceId}>Φωνή</label>
          <select id={voiceId} value={p.voiceURI} onChange={(e) => p.onVoiceChange(e.target.value)} disabled={!p.supported}>
            <option value="">Αυτόματη επιλογή</option>
            {preferred.length > 0 && (
              <optgroup label="Ελληνικές φωνές">
                {preferred.map((v) => (
                  <option key={v.voiceURI} value={v.voiceURI}>
                    {v.name} ({v.lang}){v.localService ? '' : ' — διαδικτυακή'}
                  </option>
                ))}
              </optgroup>
            )}
            {others.length > 0 && (
              <optgroup label="Άλλες γλώσσες">
                {others.map((v) => (
                  <option key={v.voiceURI} value={v.voiceURI}>
                    {v.name} ({v.lang})
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>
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
        <button type="button" className="btn btn--primary" onClick={p.onSpeak} disabled={!p.supported}>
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
        <button type="button" className="btn" onClick={p.onRepeat} disabled={!p.canRepeat || !p.supported}>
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
