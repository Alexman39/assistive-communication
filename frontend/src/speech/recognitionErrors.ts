/**
 * Maps Web Speech API error codes to user-facing Greek messages with a
 * recovery instruction (SRS FR-05, accessibility matrix AT-05).
 * Codes follow the W3C Web Speech API draft: SpeechRecognitionErrorCode.
 */

export interface RecognitionErrorInfo {
  message: string
  /** Fatal errors stop the session; non-fatal ones may auto-restart. */
  fatal: boolean
}

const ERRORS: Record<string, RecognitionErrorInfo> = {
  'not-allowed': {
    message:
      'Η πρόσβαση στο μικρόφωνο δεν επιτράπηκε. Ενεργοποιήστε την άδεια μικροφώνου από τις ρυθμίσεις του προγράμματος περιήγησης (εικονίδιο δίπλα στη διεύθυνση) και δοκιμάστε ξανά. Μπορείτε επίσης να πληκτρολογήσετε κείμενο.',
    fatal: true,
  },
  'service-not-allowed': {
    message:
      'Η υπηρεσία αναγνώρισης ομιλίας δεν είναι διαθέσιμη σε αυτό το πρόγραμμα περιήγησης ή έχει απενεργοποιηθεί. Δοκιμάστε άλλο πρόγραμμα περιήγησης ή πληκτρολογήστε κείμενο.',
    fatal: true,
  },
  'audio-capture': {
    message:
      'Δεν βρέθηκε μικρόφωνο ή δεν είναι δυνατή η λήψη ήχου. Ελέγξτε ότι το μικρόφωνο είναι συνδεδεμένο και δεν χρησιμοποιείται από άλλη εφαρμογή.',
    fatal: true,
  },
  network: {
    message:
      'Σφάλμα δικτύου: η αναγνώριση ομιλίας του προγράμματος περιήγησης χρειάζεται σύνδεση στο διαδίκτυο. Ελέγξτε τη σύνδεση και δοκιμάστε ξανά.',
    fatal: true,
  },
  'language-not-supported': {
    message:
      'Η επιλεγμένη γλώσσα δεν υποστηρίζεται από την αναγνώριση ομιλίας αυτού του προγράμματος περιήγησης.',
    fatal: true,
  },
  'no-speech': {
    message: 'Δεν ανιχνεύθηκε ομιλία. Μιλήστε πιο κοντά στο μικρόφωνο.',
    fatal: false,
  },
  aborted: { message: 'Η αναγνώριση διακόπηκε.', fatal: true },
  'bad-grammar': { message: 'Εσωτερικό σφάλμα αναγνώρισης (grammar).', fatal: true },
}

export function describeRecognitionError(code: string): RecognitionErrorInfo {
  return (
    ERRORS[code] ?? {
      message: `Άγνωστο σφάλμα αναγνώρισης (${code}). Δοκιμάστε ξανά.`,
      fatal: true,
    }
  )
}
