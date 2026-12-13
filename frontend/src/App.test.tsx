import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { MAX_EMPTY_SESSIONS } from './hooks/useSpeechRecognition'
import { VOICE_LOAD_TIMEOUT_MS } from './hooks/useSpeechSynthesis'
import { metrics } from './speech/metrics'
import { ENGLISH_VOICE, FakeRecognition, GREEK_VOICE, FakeSynth, FakeUtterance, makeSupport } from './test/fakes'

beforeEach(() => {
  FakeRecognition.reset()
  metrics.clear()
  localStorage.clear()
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const startButton = () => screen.getByRole('button', { name: /Έναρξη ηχογράφησης/ })
const transcriptBox = () => screen.getByRole('textbox', { name: /Αναγνωρισμένο κείμενο/ })

async function startListening(user: ReturnType<typeof userEvent.setup>) {
  await user.click(startButton())
  const rec = FakeRecognition.last
  act(() => rec.emitStart())
  return rec
}

describe('speech-to-text (FR-01, FR-02)', () => {
  it('configures Greek continuous recognition with interim results', async () => {
    const user = userEvent.setup()
    render(<App support={makeSupport()} />)
    const rec = await startListening(user)
    expect(rec.lang).toBe('el-GR')
    expect(rec.continuous).toBe(true)
    expect(rec.interimResults).toBe(true)
    expect(screen.getByText('Ηχογράφηση σε εξέλιξη')).toBeInTheDocument()
  })

  it('shows interim text, then appends final text to the editable transcript', async () => {
    const user = userEvent.setup()
    render(<App support={makeSupport()} />)
    const rec = await startListening(user)

    act(() => rec.emitResult('Καλημέ', false))
    expect(screen.getByTestId('interim')).toHaveTextContent('Καλημέ')

    act(() => rec.emitResult('Καλημέρα σας', true))
    expect(transcriptBox()).toHaveValue('Καλημέρα σας')
    act(() => rec.emitResult('τι κάνετε', true))
    expect(transcriptBox()).toHaveValue('Καλημέρα σας τι κάνετε')

    await user.type(transcriptBox(), ';')
    expect(transcriptBox()).toHaveValue('Καλημέρα σας τι κάνετε;')
  })

  it('announces recognised text to screen readers', async () => {
    const user = userEvent.setup()
    render(<App support={makeSupport()} />)
    const rec = await startListening(user)
    act(() => rec.emitResult('Γεια σου', true))
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('Αναγνωρίστηκε: Γεια σου'))
  })

  it('records an STT measurement with latency from Stop', async () => {
    const user = userEvent.setup()
    render(<App support={makeSupport()} />)
    const rec = await startListening(user)
    rec.stop = () => {} // keep session alive so the final result arrives after Stop
    await user.click(screen.getByRole('button', { name: /Διακοπή ηχογράφησης/ }))
    act(() => rec.emitResult('ένα δύο τρία', true))
    const [m] = metrics.all()
    expect(m).toMatchObject({ kind: 'stt', lang: 'el-GR', words: 3 })
    expect(m.kind === 'stt' && typeof m.latencyFromStopMs).toBe('number')
  })

  it('returns to idle on Stop', async () => {
    const user = userEvent.setup()
    render(<App support={makeSupport()} />)
    await startListening(user)
    await user.click(screen.getByRole('button', { name: /Διακοπή ηχογράφησης/ }))
    expect(startButton()).toBeEnabled()
    expect(screen.getByText('Ανενεργό')).toBeInTheDocument()
  })
})

describe('error handling (FR-05, AT-01, AT-05)', () => {
  it('explains how to recover from a denied microphone permission', async () => {
    const user = userEvent.setup()
    render(<App support={makeSupport()} />)
    const rec = await startListening(user)
    act(() => {
      rec.emitError('not-allowed')
      rec.end()
    })
    expect(screen.getByTestId('stt-error')).toHaveTextContent(/άδεια μικροφώνου/)
    await waitFor(() => expect(screen.getByTestId('alert')).toHaveTextContent(/άδεια μικροφώνου/))
    expect(FakeRecognition.instances).toHaveLength(1) // no restart after a fatal error
  })

  it('auto-restarts after silence, but gives up after the limit and says why', async () => {
    const user = userEvent.setup()
    render(<App support={makeSupport()} />)
    const first = await startListening(user)
    act(() => {
      first.emitError('no-speech')
      first.end()
    })
    expect(FakeRecognition.instances).toHaveLength(2)
    for (let i = 1; i < MAX_EMPTY_SESSIONS; i++) {
      const r = FakeRecognition.last
      act(() => {
        r.emitError('no-speech')
        r.end()
      })
    }
    expect(FakeRecognition.instances).toHaveLength(MAX_EMPTY_SESSIONS)
    expect(screen.getByTestId('stt-error')).toHaveTextContent(/δεν ανιχνεύθηκε ομιλία/)
    expect(startButton()).toBeEnabled()
  })

  it('reports a start() exception instead of crashing', async () => {
    const user = userEvent.setup()
    FakeRecognition.failStartWith = new Error('boom')
    render(<App support={makeSupport()} />)
    await user.click(startButton())
    expect(screen.getByTestId('stt-error')).toHaveTextContent('boom')
  })

  it('disables recording and offers alternatives when recognition is unsupported', () => {
    render(<App support={makeSupport({ recognition: null })} />)
    expect(startButton()).toBeDisabled()
    expect(screen.getByText(/δεν υποστηρίζει αναγνώριση ομιλίας/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Αναπαραγωγή/ })).toBeEnabled()
  })

  it('explains the HTTPS requirement in an insecure context', () => {
    render(<App support={makeSupport({ secureContext: false })} />)
    expect(startButton()).toBeDisabled()
    expect(screen.getByText(/ασφαλή σύνδεση/)).toBeInTheDocument()
  })
})

describe('text-to-speech (FR-03, FR-04)', () => {
  it('speaks with an automatically chosen Greek voice', async () => {
    const user = userEvent.setup()
    const synth = new FakeSynth()
    render(<App support={makeSupport({}, synth)} />)
    await user.click(screen.getByRole('button', { name: /Αναπαραγωγή/ }))
    expect(synth.spoken).toHaveLength(1)
    expect(synth.spoken[0].voice?.voiceURI).toBe('melina-el')
    expect(synth.spoken[0].lang).toBe('el-GR')
  })

  it('speaks long text in sequential chunks and reports progress', async () => {
    const user = userEvent.setup()
    const synth = new FakeSynth()
    render(<App support={makeSupport({}, synth)} />)
    const box = screen.getByRole('textbox', { name: 'Κείμενο προς εκφώνηση' })
    await user.clear(box)
    const sentence = 'Αυτή είναι μια αρκετά μεγάλη πρόταση για τον έλεγχο της τμηματοποίησης του κειμένου. '
    await user.click(box)
    await user.paste(sentence.repeat(5))
    await user.click(screen.getByRole('button', { name: /Αναπαραγωγή/ }))

    expect(synth.spoken).toHaveLength(1) // next chunk only after the previous ends
    act(() => synth.startCurrent())
    expect(screen.getByTestId('tts-state')).toHaveTextContent(/Εκφώνηση τμήματος 1 από 3/)
    act(() => synth.finishCurrent())
    act(() => synth.finishCurrent())
    act(() => synth.finishCurrent())
    expect(synth.spoken).toHaveLength(3)
    expect(screen.getByTestId('tts-state')).toHaveTextContent('Ανενεργή')
    const m = metrics.all().find((e) => e.kind === 'tts')
    expect(m).toMatchObject({ outcome: 'completed', chunks: 3 })
  })

  it('stops, and Stop is not reported as a failure', async () => {
    const user = userEvent.setup()
    const synth = new FakeSynth()
    render(<App support={makeSupport({}, synth)} />)
    await user.click(screen.getByRole('button', { name: /Αναπαραγωγή/ }))
    act(() => synth.startCurrent())
    await user.click(screen.getByRole('button', { name: /^■ ?Διακοπή$|Διακοπή$/ }))
    expect(screen.queryByText(/απέτυχε/)).not.toBeInTheDocument()
    expect(metrics.all().at(-1)).toMatchObject({ kind: 'tts', outcome: 'stopped' })
  })

  it('pauses and resumes', async () => {
    const user = userEvent.setup()
    const synth = new FakeSynth()
    render(<App support={makeSupport({}, synth)} />)
    await user.click(screen.getByRole('button', { name: /Αναπαραγωγή/ }))
    act(() => synth.startCurrent())
    await user.click(screen.getByRole('button', { name: 'Παύση' }))
    expect(synth.paused).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Συνέχιση' }))
    expect(synth.paused).toBe(false)
  })

  it('repeats the last spoken text', async () => {
    const user = userEvent.setup()
    const synth = new FakeSynth()
    render(<App support={makeSupport({}, synth)} />)
    const repeat = screen.getByRole('button', { name: /Επανάληψη/ })
    expect(repeat).toBeDisabled()
    await user.click(screen.getByRole('button', { name: /Αναπαραγωγή/ }))
    act(() => synth.finishCurrent())
    await user.click(repeat)
    expect(synth.spoken).toHaveLength(2)
    expect(synth.spoken[1].text).toBe(synth.spoken[0].text)
  })

  it('reports a synthesis failure accessibly', async () => {
    const user = userEvent.setup()
    const synth = new FakeSynth()
    render(<App support={makeSupport({}, synth)} />)
    await user.click(screen.getByRole('button', { name: /Αναπαραγωγή/ }))
    act(() => synth.failCurrent('synthesis-failed'))
    expect(screen.getByText(/Η εκφώνηση απέτυχε \(synthesis-failed\)/)).toBeInTheDocument()
  })

  it('warns when no Greek voice is installed', () => {
    render(<App support={makeSupport({}, new FakeSynth([ENGLISH_VOICE]))} />)
    expect(screen.getByTestId('no-lang-voice')).toBeInTheDocument()
  })

  it('picks up voices that load asynchronously', () => {
    const synth = new FakeSynth([])
    render(<App support={makeSupport({}, synth)} />)
    expect(screen.queryByRole('option', { name: /Melina/ })).not.toBeInTheDocument()
    act(() => synth.setVoices([ENGLISH_VOICE, { ...ENGLISH_VOICE, name: 'Melina', lang: 'el-GR', voiceURI: 'm' }]))
    expect(screen.getByRole('option', { name: /Melina/ })).toBeInTheDocument()
  })

  it('rejects empty text with an explanation', async () => {
    const user = userEvent.setup()
    const synth = new FakeSynth()
    render(<App support={makeSupport({}, synth)} />)
    await user.clear(screen.getByRole('textbox', { name: 'Κείμενο προς εκφώνηση' }))
    await user.click(screen.getByRole('button', { name: /Αναπαραγωγή/ }))
    expect(synth.spoken).toHaveLength(0)
    expect(screen.getByText('Πληκτρολογήστε κείμενο για εκφώνηση.')).toBeInTheDocument()
  })
})

describe('end-to-end pipeline: microphone → text → speech', () => {
  it('speaks the recognised transcript directly', async () => {
    const user = userEvent.setup()
    const synth = new FakeSynth()
    render(<App support={makeSupport({}, synth)} />)
    const rec = await startListening(user)
    act(() => rec.emitResult('Θέλω ένα ποτήρι νερό', true))
    await user.click(screen.getByRole('button', { name: /Διακοπή ηχογράφησης/ }))
    await user.click(screen.getByRole('button', { name: 'Εκφώνηση αυτού του κειμένου' }))
    expect(synth.spoken[0].text).toBe('Θέλω ένα ποτήρι νερό')
  })

  it('moves the transcript into the TTS field and focuses it', async () => {
    const user = userEvent.setup()
    render(<App support={makeSupport()} />)
    await user.type(transcriptBox(), 'Γεια')
    await user.click(screen.getByRole('button', { name: 'Μεταφορά στο πεδίο εκφώνησης' }))
    const tts = screen.getByRole('textbox', { name: 'Κείμενο προς εκφώνηση' })
    expect(tts).toHaveValue('Γεια')
    expect(tts).toHaveFocus()
  })
})

describe('preferences', () => {
  it('applies and remembers text size', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<App support={makeSupport()} />)
    await user.click(screen.getByRole('radio', { name: 'Πολύ μεγάλο' }))
    expect(document.documentElement.dataset.textSize).toBe('xlarge')
    unmount()
    render(<App support={makeSupport()} />)
    expect(screen.getByRole('radio', { name: 'Πολύ μεγάλο' })).toBeChecked()
  })

  it('uses the chosen recognition language', async () => {
    const user = userEvent.setup()
    render(<App support={makeSupport()} />)
    await user.selectOptions(screen.getByRole('combobox', { name: 'Γλώσσα ομιλίας' }), 'en-US')
    const rec = await startListening(user)
    expect(rec.lang).toBe('en-US')
  })
})

describe('robustness', () => {
  it('reports an exception thrown while starting speech', async () => {
    const user = userEvent.setup()
    const synth = new FakeSynth()
    synth.speak = () => {
      throw new Error('engine unavailable')
    }
    render(<App support={makeSupport({}, synth)} />)
    await user.click(screen.getByRole('button', { name: /Αναπαραγωγή/ }))
    expect(screen.getByText(/Η εκφώνηση δεν ξεκίνησε: engine unavailable/)).toBeInTheDocument()
    expect(screen.getByTestId('tts-state')).toHaveTextContent('Ανενεργή')
  })
})

describe('voice list (large voice sets, missing voices)', () => {
  const manyVoices = [
    { ...ENGLISH_VOICE },
    { name: 'Greek', lang: 'el', voiceURI: 'espeak-el', localService: true, default: false },
    ...Array.from({ length: 50 }, (_, i) => ({
      name: `Other ${i}`,
      lang: 'fr-FR',
      voiceURI: `fr-${i}`,
      localService: true,
      default: false,
    })),
  ]
  const voiceSelect = () => screen.getByRole('combobox', { name: 'Φωνή' })

  it('lists only voices for the selected language until asked for more', async () => {
    const user = userEvent.setup()
    render(<App support={makeSupport({}, new FakeSynth(manyVoices))} />)
    expect(screen.getByRole('group', { name: 'Φωνές: Ελληνικά' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Other 0/ })).not.toBeInTheDocument()
    expect(voiceSelect().querySelectorAll('option')).toHaveLength(2) // auto + Greek

    await user.click(screen.getByRole('checkbox', { name: 'Εμφάνιση φωνών άλλων γλωσσών (51)' }))
    expect(screen.getByRole('option', { name: /Other 0/ })).toBeInTheDocument()
    expect(voiceSelect().querySelectorAll('option')).toHaveLength(53)
  })

  it('keeps a previously chosen other-language voice visible and selected', () => {
    localStorage.setItem('pref.voice', JSON.stringify('fr-7'))
    render(<App support={makeSupport({}, new FakeSynth(manyVoices))} />)
    expect(voiceSelect()).toHaveValue('fr-7')
    expect(screen.queryByRole('option', { name: /Other 8/ })).not.toBeInTheDocument()
  })

  it('labels the voice group with the selected language, not always Greek', async () => {
    const user = userEvent.setup()
    render(<App support={makeSupport()} />)
    await user.selectOptions(screen.getByRole('combobox', { name: 'Γλώσσα ομιλίας' }), 'en-US')
    expect(screen.getByRole('group', { name: 'Φωνές: Αγγλικά (ΗΠΑ)' })).toBeInTheDocument()
  })

  describe('when the browser exposes no voices', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    it('waits for loading, then warns, with a Linux hint on Linux', () => {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (X11; Linux x86_64) Chrome/159')
      render(<App support={makeSupport({}, new FakeSynth([]))} />)
      expect(screen.queryByTestId('no-voices')).not.toBeInTheDocument() // no flash while loading
      act(() => vi.advanceTimersByTime(VOICE_LOAD_TIMEOUT_MS))
      expect(screen.getByTestId('no-voices')).toHaveTextContent('--enable-speech-dispatcher')
    })

    it('omits the Linux hint elsewhere', () => {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/159')
      render(<App support={makeSupport({}, new FakeSynth([]))} />)
      act(() => vi.advanceTimersByTime(VOICE_LOAD_TIMEOUT_MS))
      expect(screen.getByTestId('no-voices')).not.toHaveTextContent('speech-dispatcher')
    })

    it('treats Android as not Linux', () => {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 14) Chrome/159 Mobile')
      render(<App support={makeSupport({}, new FakeSynth([]))} />)
      act(() => vi.advanceTimersByTime(VOICE_LOAD_TIMEOUT_MS))
      expect(screen.getByTestId('no-voices')).not.toHaveTextContent('speech-dispatcher')
    })

    it('does not warn once voices arrive', () => {
      const synth = new FakeSynth([])
      render(<App support={makeSupport({}, synth)} />)
      act(() => synth.setVoices([GREEK_VOICE]))
      act(() => vi.advanceTimersByTime(VOICE_LOAD_TIMEOUT_MS))
      expect(screen.queryByTestId('no-voices')).not.toBeInTheDocument()
    })
  })
})

describe('sessions that end with no result and no error (Chrome 159 / Linux)', () => {
  it('stops restarting after the limit instead of looping forever', async () => {
    const user = userEvent.setup()
    render(<App support={makeSupport()} />)
    await startListening(user)
    for (let i = 0; i < MAX_EMPTY_SESSIONS + 5; i++) {
      const r = FakeRecognition.last
      if (!r.started) break
      act(() => r.endSilently())
    }
    expect(FakeRecognition.instances).toHaveLength(MAX_EMPTY_SESSIONS)
    expect(startButton()).toBeEnabled()
    expect(screen.getByTestId('stt-error')).toHaveTextContent(/δεν ανιχνεύθηκε ομιλία/)
  })

  it('says the service returned no text when speech was detected', async () => {
    const user = userEvent.setup()
    render(<App support={makeSupport()} />)
    await startListening(user)
    for (let i = 0; i < MAX_EMPTY_SESSIONS; i++) {
      const r = FakeRecognition.last
      act(() => {
        r.emitSpeechStart()
        r.endSilently()
      })
    }
    expect(screen.getByTestId('stt-error')).toHaveTextContent(/δεν επέστρεψε κείμενο/)
    await waitFor(() => expect(screen.getByTestId('alert')).toHaveTextContent(/δεν επέστρεψε κείμενο/))
  })

  it('tells the user when they stop after speaking but nothing was recognised', async () => {
    const user = userEvent.setup()
    render(<App support={makeSupport()} />)
    const rec = await startListening(user)
    act(() => rec.emitSpeechStart())
    await user.click(screen.getByRole('button', { name: /Διακοπή ηχογράφησης/ }))
    expect(screen.getByTestId('stt-error')).toHaveTextContent(/δεν επέστρεψε κείμενο/)
  })

  it('a recognised result resets the empty-session count', async () => {
    const user = userEvent.setup()
    render(<App support={makeSupport()} />)
    await startListening(user)
    act(() => FakeRecognition.last.endSilently())
    act(() => FakeRecognition.last.endSilently())
    act(() => FakeRecognition.last.emitResult('γεια', true))
    act(() => FakeRecognition.last.endSilently())
    act(() => FakeRecognition.last.endSilently())
    expect(FakeRecognition.last.started).toBe(true) // still listening
    expect(screen.queryByTestId('stt-error')).not.toBeInTheDocument()
  })
})
