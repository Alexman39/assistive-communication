import { useSyncExternalStore } from 'react'
import { environmentSnapshot, metrics } from '../speech/metrics'

/** Research view: raw per-event measurements for the feasibility study. */
export function MetricsPanel() {
  const entries = useSyncExternalStore(metrics.subscribe, metrics.all)

  const exportJson = () => {
    const blob = new Blob([JSON.stringify({ environment: environmentSnapshot(), entries }, null, 2)], {
      type: 'application/json',
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `measurements-${new Date().toISOString().replace(/[:.]/g, '-')}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <details className="panel">
      <summary>
        <h2 id="metrics-heading">Μετρήσεις αξιολόγησης ({entries.length})</h2>
      </summary>
      <p className="note">
        Καταγραφές χρόνου απόκρισης για την ερευνητική αξιολόγηση. Παραμένουν μόνο σε αυτή την καρτέλα μέχρι να τις
        εξαγάγετε.
      </p>
      {entries.length > 0 ? (
        <div className="table-wrap" tabIndex={0} role="region" aria-labelledby="metrics-heading">
          <table>
            <caption className="visually-hidden">Μετρήσεις ανά συμβάν</caption>
            <thead>
              <tr>
                <th scope="col">Τύπος</th>
                <th scope="col">Γλώσσα</th>
                <th scope="col">Μέγεθος</th>
                <th scope="col">Καθυστέρηση (ms)</th>
                <th scope="col">Αποτέλεσμα</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e, i) => (
                <tr key={i}>
                  <td>{e.kind === 'stt' ? 'Ομιλία→Κείμενο' : 'Κείμενο→Ομιλία'}</td>
                  <td>{e.lang}</td>
                  <td>{e.kind === 'stt' ? `${e.words} λέξεις` : `${e.chars} χαρ.`}</td>
                  <td>
                    {e.kind === 'stt'
                      ? (e.latencyFromSpeechEndMs ?? e.latencyFromStopMs ?? '—')
                      : (e.latencyToStartMs ?? '—')}
                  </td>
                  <td>{e.kind === 'stt' ? e.text : e.outcome}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>Δεν υπάρχουν μετρήσεις ακόμη.</p>
      )}
      <div className="controls">
        <button type="button" className="btn" onClick={exportJson} disabled={entries.length === 0}>
          Εξαγωγή JSON
        </button>
        <button type="button" className="btn" onClick={() => metrics.clear()} disabled={entries.length === 0}>
          Διαγραφή μετρήσεων
        </button>
      </div>
    </details>
  )
}
