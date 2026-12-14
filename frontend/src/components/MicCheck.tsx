import { useId } from 'react'
import type { MicTestResult } from '../hooks/useMicTest'
import { meterValue, type MicDevice } from '../speech/recorder'

interface Props {
  devices: MicDevice[]
  /** Selected deviceId; '' = system default. */
  value: string
  onChange: (deviceId: string) => void
  /** Disables the selector and test while recording or testing. */
  busy: boolean
  testing: boolean
  onTest: () => void
  /** Current input level (RMS) while the mic is open, else null. */
  level: number | null
  result: MicTestResult | null
}

/**
 * Microphone choice and a quick check before recording.
 * Deaf / hard-of-hearing users can watch the level meter; blind / low-vision users get the
 * outcome announced and can play the test back, so neither has to rely on the other channel.
 */
export function MicCheck(p: Props) {
  const selectId = useId()
  const meterLabelId = useId()
  const unnamed = p.devices.length > 0 && p.devices.every((d) => !d.label)

  return (
    <div className="mic-check">
      <div className="mic-check__row">
        <div>
          <label htmlFor={selectId}>Μικρόφωνο</label>
          <select id={selectId} value={p.value} onChange={(e) => p.onChange(e.target.value)} disabled={p.busy}>
            <option value="">Προεπιλογή συστήματος</option>
            {p.devices.map((d, i) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || `Μικρόφωνο ${i + 1}`}
              </option>
            ))}
          </select>
        </div>
        <button type="button" className="btn" onClick={p.onTest} disabled={p.busy}>
          {p.testing ? 'Δοκιμή σε εξέλιξη — μιλήστε τώρα…' : 'Δοκιμή μικροφωνίου (3 δευτ.)'}
        </button>
      </div>
      {unnamed && (
        <p className="note">Τα ονόματα των μικροφώνων εμφανίζονται μετά την πρώτη άδεια χρήσης του μικροφώνου.</p>
      )}

      {p.level !== null && (
        <div className="mic-check__meter">
          <span id={meterLabelId}>Στάθμη ήχου</span>
          <meter
            role="meter"
            aria-labelledby={meterLabelId}
            min={0}
            max={1}
            low={0.05}
            optimum={0.5}
            value={meterValue(p.level)}
          />
        </div>
      )}

      {p.result && (
        <p
          className={`notice ${p.result.heard ? 'notice--ok' : 'notice--error'}`}
          data-testid="mic-test-result"
        >
          {p.result.message}
        </p>
      )}
      {p.result?.url && (
        <audio data-testid="mic-test-playback" controls src={p.result.url} aria-label="Αναπαραγωγή της δοκιμής μικροφωνίου" />
      )}
    </div>
  )
}
