import { useId, type ReactNode } from 'react'
import type { SttEngineChoice, WhisperHealthState } from '../App'
import type { RecognitionStatus } from '../hooks/useSpeechRecognition'

interface Props {
  engine: SttEngineChoice
  whisperHealth: WhisperHealthState
  onRetryWhisper: () => void
  supported: boolean
  secureContext: boolean
  status: RecognitionStatus
  interim: string
  /** Microphone name while recording (Whisper engine only). */
  device?: string
  /** Non-fatal problem during recording (e.g. no sound arriving). */
  warning?: string | null
  /** Microphone selector and check (Whisper engine only). */
  micCheck?: ReactNode
  /** Another microphone task (the check) is running. */
  startBlocked?: boolean
  error: string | null
  transcript: string
  onTranscriptChange: (text: string) => void
  onStart: () => void
  onStop: () => void
  onSpeakTranscript: () => void
  onSendToTts: () => void
  onCopy: () => void
  onDownload: () => void
  onClear: () => void
}

const STATUS_TEXT: Record<RecognitionStatus, string> = {
  idle: 'Ανενεργό',
  starting: 'Εκκίνηση…',
  listening: 'Ηχογράφηση σε εξέλιξη',
  stopping: 'Ολοκλήρωση επεξεργασίας…',
  transcribing: 'Μετατροπή σε κείμενο…',
}

export function SttPanel(p: Props) {
  const transcriptId = useId()
  const helpId = useId()
  const active = p.status !== 'idle'
  const hasText = p.transcript.trim().length > 0
  const whisper = p.engine === 'whisper'
  const whisperDown = whisper && p.whisperHealth.state === 'down'
  const canStart =
    p.supported && p.secureContext && !p.startBlocked && !(whisper && p.whisperHealth.state !== 'ok')

  return (
    <section aria-labelledby="stt-heading" className="panel">
      <h2 id="stt-heading">1. Ομιλία σε κείμενο</h2>

      {!p.secureContext && (
        <p className="notice notice--error">
          Η σελίδα δεν φορτώθηκε με ασφαλή σύνδεση (HTTPS ή localhost), οπότε το μικρόφωνο δεν μπορεί να χρησιμοποιηθεί.
        </p>
      )}
      {p.secureContext && !p.supported && (
        <p className="notice notice--error">
          {whisper
            ? 'Αυτό το πρόγραμμα περιήγησης δεν επιτρέπει ηχογράφηση από το μικρόφωνο. Πληκτρολογήστε το κείμενο παρακάτω.'
            : 'Αυτό το πρόγραμμα περιήγησης δεν υποστηρίζει αναγνώριση ομιλίας (π.χ. Firefox). Επιλέξτε «Τοπικό Whisper» ή πληκτρολογήστε το κείμενο παρακάτω.'}{' '}
          Η εκφώνηση κειμένου λειτουργεί κανονικά.
        </p>
      )}
      {whisperDown && (
        <div className="notice notice--error" data-testid="whisper-down">
          <p>
            Ο τοπικός διακομιστής αναγνώρισης (Whisper) δεν εκτελείται. Εκκινήστε τον από τον φάκελο{' '}
            <code>backend</code> με την εντολή <code>uv run uvicorn app.main:app --port 8000</code>, ή επιλέξτε
            αναγνώριση από το πρόγραμμα περιήγησης.
          </p>
          <button type="button" className="btn" onClick={p.onRetryWhisper}>
            Έλεγχος ξανά
          </button>
        </div>
      )}

      <p id={helpId} className="note">
        {whisper
          ? `Η αναγνώριση γίνεται τοπικά στον υπολογιστή σας με το μοντέλο Whisper${p.whisperHealth.model ? ` (${p.whisperHealth.model})` : ''}. Ο ήχος δεν αποστέλλεται σε τρίτους και δεν αποθηκεύεται. Το κείμενο εμφανίζεται μετά τη «Διακοπή».`
          : 'Η αναγνώριση γίνεται από το πρόγραμμα περιήγησης και μπορεί να στέλνει τον ήχο σε υπηρεσία του κατασκευαστή του (π.χ. Google ή Apple). Μην ηχογραφείτε ευαίσθητες πληροφορίες. Η εφαρμογή δεν αποθηκεύει ήχο.'}
      </p>

      {p.micCheck}

      <div className="controls">
        {!active ? (
          <button
            type="button"
            className="btn btn--primary"
            onClick={p.onStart}
            disabled={!canStart}
            aria-describedby={helpId}
          >
            <span aria-hidden="true">🎙 </span>Έναρξη ηχογράφησης
          </button>
        ) : (
          <button
            type="button"
            className="btn btn--danger"
            onClick={p.onStop}
            disabled={p.status === 'stopping' || p.status === 'transcribing' || p.status === 'starting'}
          >
            <span aria-hidden="true">■ </span>Διακοπή ηχογράφησης
          </button>
        )}
        <p className={`recording-state ${p.status === 'listening' ? 'recording-state--on' : ''}`}>
          <span aria-hidden="true">{p.status === 'listening' ? '● ' : '○ '}</span>
          Κατάσταση μικροφώνου: <strong>{STATUS_TEXT[p.status]}</strong>
        </p>
        {p.status === 'listening' && p.device && (
          <p className="mic-device" data-testid="mic-device">
            Μικρόφωνο: {p.device}
          </p>
        )}
      </div>

      {p.warning && (
        <p className="notice notice--warn" data-testid="stt-warning">
          {p.warning}
        </p>
      )}
      {p.error && (
        <p className="notice notice--error" data-testid="stt-error">
          {p.error}
        </p>
      )}

      {!whisper && (
        <div className="interim" aria-hidden={!p.interim}>
          <span className="interim__label">Ζωντανή απομαγνητοφώνηση (προσωρινή):</span>{' '}
          <span data-testid="interim">{p.interim || '—'}</span>
        </div>
      )}

      <label htmlFor={transcriptId}>Αναγνωρισμένο κείμενο (μπορείτε να το διορθώσετε ή να πληκτρολογήσετε)</label>
      <textarea
        id={transcriptId}
        className="big-text"
        rows={6}
        value={p.transcript}
        onChange={(e) => p.onTranscriptChange(e.target.value)}
        placeholder="Το κείμενο θα εμφανιστεί εδώ"
      />

      <div className="controls">
        <button type="button" className="btn btn--primary" onClick={p.onSpeakTranscript} disabled={!hasText}>
          Εκφώνηση αυτού του κειμένου
        </button>
        <button type="button" className="btn" onClick={p.onSendToTts} disabled={!hasText}>
          Μεταφορά στο πεδίο εκφώνησης
        </button>
        <button type="button" className="btn" onClick={p.onCopy} disabled={!hasText}>
          Αντιγραφή
        </button>
        <button type="button" className="btn" onClick={p.onDownload} disabled={!hasText}>
          Λήψη ως αρχείο .txt
        </button>
        <button type="button" className="btn" onClick={p.onClear} disabled={!hasText}>
          Καθαρισμός
        </button>
      </div>
    </section>
  )
}
