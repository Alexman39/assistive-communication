import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { MAX_EMPTY_SESSIONS } from './hooks/useSpeechRecognition'
import { VOICE_LOAD_TIMEOUT_MS } from './hooks/useSpeechSynthesis'
import { MAX_RECORDING_MS, SILENCE_WARN_MS } from './hooks/useWhisperRecognition'
import { MIC_TEST_MS } from './hooks/useMicTest'
import { MSG_SERVER_DOWN, SttServiceError } from './speech/whisperClient'
import { TtsServiceError } from './speech/piperClient'
import { metrics } from './speech/metrics'
import { ENGLISH_VOICE, FakeAudio, FakePiper, FakeRecognition, FakeRecorder, FakeWhisper, GREEK_VOICE, FakeSynth, FakeUtterance, makeSupport } from './test/fakes'

beforeEach(() => {
  FakeRecognition.reset()
  metrics.clear()
  localStorage.clear()
  // Most suites exercise the browser engine; the Whisper suite switches explicitly.
  localStorage.setItem('pref.sttEngine', JSON.stringify('browser'))
  // Likewise, most TTS suites exercise the system voices; the Piper suite switches explicitly.
  localStorage.setItem('pref.ttsEngine', JSON.stringify('system'))
  FakeAudio.all = []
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

describe('local Whisper recognition', () => {
  const useWhisper = () => localStorage.setItem('pref.sttEngine', JSON.stringify('whisper'))

  async function renderWhisper(opts: { recorder?: FakeRecorder; whisper?: FakeWhisper; synth?: FakeSynth } = {}) {
    const recorder = opts.recorder ?? new FakeRecorder()
    const whisper = opts.whisper ?? new FakeWhisper()
    const utils = render(<App support={makeSupport({ recorder, whisper }, opts.synth)} />)
    await waitFor(() => expect(startButton()).toBeEnabled())
    return { recorder, whisper, ...utils }
  }

  beforeEach(useWhisper)

  it('is the default engine on a fresh profile and explains that audio stays local', async () => {
    localStorage.clear()
    await renderWhisper()
    expect(screen.getByRole('radio', { name: /Τοπικό Whisper/ })).toBeChecked()
    expect(screen.getByText(/τοπικά στον υπολογιστή σας με το μοντέλο Whisper \(small\)/)).toBeInTheDocument()
  })

  it('records, transcribes after Stop, and appends the text', async () => {
    const user = userEvent.setup()
    const { recorder, whisper } = await renderWhisper()
    await user.click(startButton())
    expect(await screen.findByText('Ηχογράφηση σε εξέλιξη')).toBeInTheDocument()
    expect(recorder.active).toBe(1)

    await user.click(screen.getByRole('button', { name: /Διακοπή ηχογράφησης/ }))
    expect(await screen.findByText('Μετατροπή σε κείμενο…')).toBeInTheDocument()
    expect(recorder.active).toBe(0) // microphone released before upload
    expect(whisper.calls[0].lang).toBe('el-GR')

    await act(async () => whisper.respond('Θέλω νερό'))
    expect(transcriptBox()).toHaveValue('Θέλω νερό')
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('Αναγνωρίστηκε: Θέλω νερό'))
    expect(metrics.all()[0]).toMatchObject({
      kind: 'stt',
      engine: 'whisper-local:small',
      serverProcessingMs: 800,
      audioDurationS: 2.5,
    })
  })

  it('blocks recording with instructions when the server is not running, and recovers on retry', async () => {
    const user = userEvent.setup()
    const whisper = new FakeWhisper()
    whisper.healthy = false
    render(<App support={makeSupport({ whisper })} />)
    expect(await screen.findByTestId('whisper-down')).toHaveTextContent('uv run uvicorn app.main:app')
    expect(startButton()).toBeDisabled()
    whisper.healthy = true
    await user.click(screen.getByRole('button', { name: 'Έλεγχος ξανά' }))
    await waitFor(() => expect(startButton()).toBeEnabled())
    expect(screen.queryByTestId('whisper-down')).not.toBeInTheDocument()
  })

  it('shows which microphone is recording', async () => {
    const user = userEvent.setup()
    await renderWhisper()
    await user.click(startButton())
    expect(await screen.findByTestId('mic-device')).toHaveTextContent('Logitech USB Webcam Mic')
  })

  it('does not upload an empty recording and names the microphone in the error', async () => {
    const user = userEvent.setup()
    const recorder = new FakeRecorder()
    recorder.emptyAudio = true
    recorder.deviceLabel = 'WH-CH720N'
    const { whisper } = await renderWhisper({ recorder })
    await user.click(startButton())
    await user.click(await screen.findByRole('button', { name: /Διακοπή ηχογράφησης/ }))
    const err = await screen.findByTestId('stt-error')
    expect(err).toHaveTextContent('Δεν καταγράφηκε ήχος')
    expect(err).toHaveTextContent('WH-CH720N')
    expect(whisper.calls).toHaveLength(0)
    await waitFor(() => expect(screen.getByTestId('alert')).toHaveTextContent('Δεν καταγράφηκε ήχος'))
    expect(startButton()).toBeEnabled()
  })

  it('stops and transcribes what it has when the microphone disconnects mid-recording', async () => {
    const user = userEvent.setup()
    const { recorder, whisper } = await renderWhisper()
    await user.click(startButton())
    await screen.findByText('Ηχογράφηση σε εξέλιξη')
    act(() => recorder.endTrack())
    await waitFor(() => expect(whisper.calls).toHaveLength(1))
    expect(recorder.active).toBe(0)
    await waitFor(() => expect(screen.getByTestId('alert')).toHaveTextContent('Το μικρόφωνο αποσυνδέθηκε'))
    await act(async () => whisper.respond('Γεια'))
    expect(transcriptBox()).toHaveValue('Γεια')
  })

  it('reports a server failure during transcription and returns to idle', async () => {
    const user = userEvent.setup()
    const { whisper } = await renderWhisper()
    await user.click(startButton())
    await user.click(await screen.findByRole('button', { name: /Διακοπή ηχογράφησης/ }))
    await act(async () => whisper.fail(new SttServiceError('unreachable', MSG_SERVER_DOWN)))
    expect(screen.getByTestId('stt-error')).toHaveTextContent(/δεν αποκρίνεται/)
    await waitFor(() => expect(screen.getByTestId('alert')).toHaveTextContent(/δεν αποκρίνεται/))
    expect(startButton()).toBeEnabled()
  })

  it('says so when the recording contained no recognisable speech', async () => {
    const user = userEvent.setup()
    const { whisper } = await renderWhisper()
    await user.click(startButton())
    await user.click(await screen.findByRole('button', { name: /Διακοπή ηχογράφησης/ }))
    await act(async () => whisper.respond('   '))
    expect(screen.getByTestId('stt-error')).toHaveTextContent(/Δεν αναγνωρίστηκε ομιλία/)
    expect(transcriptBox()).toHaveValue('')
  })

  it.each([
    ['NotAllowedError', /άδεια μικροφώνου/],
    ['NotFoundError', /Δεν βρέθηκε μικρόφωνο/],
    ['NotReadableError', /Δεν βρέθηκε μικρόφωνο/],
  ])('maps microphone error %s to recovery instructions', async (name, msg) => {
    const user = userEvent.setup()
    const recorder = new FakeRecorder()
    recorder.startError = new DOMException('x', name)
    await renderWhisper({ recorder })
    await user.click(startButton())
    expect(await screen.findByTestId('stt-error')).toHaveTextContent(msg)
    expect(startButton()).toBeEnabled()
  })

  it('locks language and engine while recording', async () => {
    const user = userEvent.setup()
    await renderWhisper()
    await user.click(startButton())
    await screen.findByText('Ηχογράφηση σε εξέλιξη')
    expect(screen.getByRole('combobox', { name: 'Γλώσσα ομιλίας' })).toBeDisabled()
    expect(screen.getByRole('radio', { name: /Πρόγραμμα περιήγησης/ })).toBeDisabled()
  })

  it('stops automatically at the maximum recording length', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      const { whisper } = await renderWhisper()
      await user.click(startButton())
      await screen.findByText('Ηχογράφηση σε εξέλιξη')
      await act(async () => vi.advanceTimersByTime(MAX_RECORDING_MS))
      await waitFor(() => expect(whisper.calls).toHaveLength(1))
    } finally {
      vi.useRealTimers()
    }
  })

  it('releases the microphone if the page is closed while recording', async () => {
    const user = userEvent.setup()
    const { recorder, unmount } = await renderWhisper()
    await user.click(startButton())
    await screen.findByText('Ηχογράφηση σε εξέλιξη')
    unmount()
    expect(recorder.cancelled).toBe(1)
  })

  it('switching to the browser engine uses Web Speech recognition', async () => {
    const user = userEvent.setup()
    await renderWhisper()
    await user.click(screen.getByRole('radio', { name: /Πρόγραμμα περιήγησης/ }))
    await user.click(startButton())
    expect(FakeRecognition.instances).toHaveLength(1)
  })
})

describe('microphone check (Whisper engine)', () => {
  beforeEach(() => {
    localStorage.setItem('pref.sttEngine', JSON.stringify('whisper'))
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:mic-test'), revokeObjectURL: vi.fn() }))
  })

  const micSelect = () => screen.getByRole('combobox', { name: 'Μικρόφωνο' })
  const testButton = () => screen.getByRole('button', { name: /Δοκιμή μικροφωνίου/ })

  async function renderMic(recorder = new FakeRecorder()) {
    render(<App support={makeSupport({ recorder })} />)
    await waitFor(() => expect(startButton()).toBeEnabled())
    await waitFor(() => expect(micSelect()).toHaveTextContent('WH-CH720N'))
    return recorder
  }

  async function runMicTest(user: ReturnType<typeof userEvent.setup>) {
    await user.click(testButton())
    await act(async () => vi.advanceTimersByTime(MIC_TEST_MS + 200))
  }

  describe('with fake timers', () => {
    beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }))
    afterEach(() => vi.useRealTimers())

    it('test: confirms sound was heard, names the mic, and offers playback', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      const recorder = await renderMic()
      await runMicTest(user)
      const result = await screen.findByTestId('mic-test-result')
      expect(result).toHaveTextContent('Ο ήχος ανιχνεύθηκε')
      expect(result).toHaveTextContent('Logitech USB Webcam Mic')
      expect(screen.getByTestId('mic-test-playback')).toHaveAttribute('src', 'blob:mic-test')
      await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('Ο ήχος ανιχνεύθηκε'))
      expect(recorder.active).toBe(0) // microphone released after the test
    })

    it('test: reports silence (no sound) as a failure, assertively', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      const recorder = new FakeRecorder()
      recorder.levelValue = 0
      await renderMic(recorder)
      await runMicTest(user)
      expect(await screen.findByTestId('mic-test-result')).toHaveTextContent('Δεν ανιχνεύθηκε ήχος')
      await waitFor(() => expect(screen.getByTestId('alert')).toHaveTextContent('Δεν ανιχνεύθηκε ήχος'))
      expect(screen.queryByTestId('mic-test-playback')).not.toBeInTheDocument()
    })

    it('test: an empty recording counts as no sound even if the level is unknown', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      const recorder = new FakeRecorder()
      recorder.levelValue = null
      recorder.emptyAudio = true
      await renderMic(recorder)
      await runMicTest(user)
      expect(await screen.findByTestId('mic-test-result')).toHaveTextContent('Δεν ανιχνεύθηκε ήχος')
    })

    it('test: recording is blocked while the test runs', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      await renderMic()
      await user.click(testButton())
      await waitFor(() => expect(startButton()).toBeDisabled())
      await act(async () => vi.advanceTimersByTime(MIC_TEST_MS + 200))
      await waitFor(() => expect(startButton()).toBeEnabled())
    })

    it('warns during recording when no sound arrives, without stopping', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      const recorder = new FakeRecorder()
      recorder.levelValue = 0
      await renderMic(recorder)
      await user.click(startButton())
      await screen.findByText('Ηχογράφηση σε εξέλιξη')
      await act(async () => vi.advanceTimersByTime(SILENCE_WARN_MS + 300))
      expect(await screen.findByTestId('stt-warning')).toHaveTextContent('Δεν ανιχνεύεται ήχος')
      await waitFor(() => expect(screen.getByTestId('alert')).toHaveTextContent('Δεν ανιχνεύεται ήχος'))
      expect(screen.getByText('Ηχογράφηση σε εξέλιξη')).toBeInTheDocument()
    })

    it('does not warn when sound is arriving', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      await renderMic()
      await user.click(startButton())
      await screen.findByText('Ηχογράφηση σε εξέλιξη')
      await act(async () => vi.advanceTimersByTime(SILENCE_WARN_MS + 300))
      expect(screen.queryByTestId('stt-warning')).not.toBeInTheDocument()
      expect(screen.getByRole('meter', { name: 'Στάθμη ήχου' })).toBeInTheDocument()
    })
  })

  it('lists microphones by name and records from the chosen one; the choice is remembered', async () => {
    const user = userEvent.setup()
    const recorder = await renderMic()
    await user.selectOptions(micSelect(), 'WH-CH720N')
    await user.click(startButton())
    await screen.findByText('Ηχογράφηση σε εξέλιξη')
    expect(recorder.requested).toEqual(['bt'])
    expect(screen.getByTestId('mic-device')).toHaveTextContent('WH-CH720N')
    expect(JSON.parse(localStorage.getItem('pref.micDeviceId')!)).toBe('bt')
  })

  it('uses the system default when the saved microphone is gone, and says so', async () => {
    localStorage.setItem('pref.micDeviceId', JSON.stringify('unplugged'))
    const user = userEvent.setup()
    const recorder = await renderMic()
    expect(micSelect()).toHaveValue('')
    await user.click(startButton())
    await screen.findByText('Ηχογράφηση σε εξέλιξη')
    expect(recorder.requested).toEqual([''])
  })

  it('announces a fallback when the chosen microphone cannot be opened', async () => {
    const user = userEvent.setup()
    const recorder = await renderMic()
    await user.selectOptions(micSelect(), 'WH-CH720N')
    recorder.devices = [recorder.devices[0]] // removed after the list was shown, without an event
    await user.click(startButton())
    await waitFor(() => expect(screen.getByTestId('alert')).toHaveTextContent('χρησιμοποιείται το προεπιλεγμένο'))
  })

  it('refreshes the list when microphones are plugged in or removed', async () => {
    const recorder = await renderMic()
    act(() => recorder.changeDevices([{ deviceId: 'usb2', label: 'Rode NT-USB' }]))
    await waitFor(() => expect(micSelect()).toHaveTextContent('Rode NT-USB'))
    expect(micSelect()).not.toHaveTextContent('WH-CH720N')
  })

  it('is not shown for the browser engine (it always uses the system default)', async () => {
    localStorage.setItem('pref.sttEngine', JSON.stringify('browser'))
    render(<App support={makeSupport()} />)
    expect(screen.queryByRole('combobox', { name: 'Μικρόφωνο' })).not.toBeInTheDocument()
  })
})

describe('local Piper voice (text-to-speech)', () => {
  beforeEach(() => {
    localStorage.setItem('pref.ttsEngine', JSON.stringify('piper'))
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:tts'), revokeObjectURL: vi.fn() }))
  })

  const playButton = () => screen.getByRole('button', { name: /Αναπαραγωγή/ })
  const stopTts = () => within(screen.getByRole('region', { name: /Κείμενο σε ομιλία/ })).getByRole('button', { name: /Διακοπή/ })
  const ttsState = () => screen.getByTestId('tts-state')

  async function renderPiper(opts: { piper?: FakePiper; synth?: FakeSynth } = {}) {
    const piper = opts.piper ?? new FakePiper()
    const synth = opts.synth ?? new FakeSynth()
    render(<App support={makeSupport({ piper }, synth)} />)
    await screen.findByTestId('piper-active')
    return { piper, synth }
  }

  it('is the default and speaks Greek through the local voice, announcing start and end', async () => {
    localStorage.removeItem('pref.ttsEngine')
    const user = userEvent.setup()
    const { piper, synth } = await renderPiper()
    expect(screen.getByRole('radio', { name: /Ελληνική φωνή Piper/ })).toBeChecked()
    await user.click(playButton())
    expect(piper.calls[0]).toMatchObject({ lang: 'el-GR', rate: 1 })
    expect(ttsState()).toHaveTextContent('Προετοιμασία')
    await act(async () => piper.respond())
    expect(FakeAudio.last.src).toBe('blob:tts')
    expect(FakeAudio.last.plays).toBe(1)
    expect(synth.spoken).toHaveLength(0) // system voices not used
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('Η εκφώνηση ξεκίνησε'))
    act(() => FakeAudio.last.end())
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('Η εκφώνηση ολοκληρώθηκε'))
    expect(ttsState()).toHaveTextContent('Ανενεργή')
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:tts')
    expect(metrics.all().at(-1)).toMatchObject({ kind: 'tts', engine: 'piper:el_GR-joy-medium', outcome: 'completed' })
  })

  it('passes the speed setting to the server', async () => {
    localStorage.setItem('pref.rate', JSON.stringify(1.5))
    const user = userEvent.setup()
    const { piper } = await renderPiper()
    await user.click(playButton())
    expect(piper.calls[0].rate).toBe(1.5)
  })

  it('stop: cancels a pending request and stops playback', async () => {
    const user = userEvent.setup()
    const { piper } = await renderPiper()
    await user.click(playButton())
    await user.click(stopTts())
    expect(piper.calls[0].signal?.aborted).toBe(true)
    expect(ttsState()).toHaveTextContent('Ανενεργή')

    await user.click(playButton())
    await act(async () => piper.respond())
    await user.click(stopTts())
    expect(FakeAudio.last.pauses).toBe(1)
    expect(ttsState()).toHaveTextContent('Ανενεργή')
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('Η εκφώνηση διακόπηκε'))
  })

  it('pause and resume control the audio', async () => {
    const user = userEvent.setup()
    const { piper } = await renderPiper()
    await user.click(playButton())
    await act(async () => piper.respond())
    await user.click(screen.getByRole('button', { name: 'Παύση' }))
    expect(FakeAudio.last.pauses).toBe(1)
    expect(ttsState()).toHaveTextContent('Σε παύση')
    await user.click(screen.getByRole('button', { name: 'Συνέχιση' }))
    expect(FakeAudio.last.plays).toBe(2)
  })

  it('reports a synthesis failure assertively and returns to idle', async () => {
    const user = userEvent.setup()
    const { piper } = await renderPiper()
    await user.click(playButton())
    await act(async () => piper.fail(new TtsServiceError('Ο τοπικός διακομιστής φωνής δεν αποκρίνεται.')))
    await waitFor(() => expect(screen.getByTestId('alert')).toHaveTextContent('δεν αποκρίνεται'))
    expect(ttsState()).toHaveTextContent('Ανενεργή')
  })

  it('falls back to system voices, and says so, when Piper has no voice for the language', async () => {
    localStorage.setItem('pref.lang', JSON.stringify('en-US'))
    const user = userEvent.setup()
    const piper = new FakePiper()
    const synth = new FakeSynth()
    render(<App support={makeSupport({ piper }, synth)} />)
    expect(await screen.findByTestId('piper-unavailable')).toHaveTextContent('φωνές του συστήματος')
    await user.click(playButton())
    expect(piper.calls).toHaveLength(0)
    expect(synth.spoken.length).toBeGreaterThan(0)
  })

  it('in fallback, Stop controls the system voice that is actually speaking', async () => {
    localStorage.setItem('pref.lang', JSON.stringify('en-US'))
    const user = userEvent.setup()
    const synth = new FakeSynth()
    render(<App support={makeSupport({ piper: new FakePiper() }, synth)} />)
    await screen.findByTestId('piper-unavailable')
    await user.click(playButton())
    await waitFor(() => expect(ttsState()).not.toHaveTextContent('Ανενεργή'))
    const before = synth.cancelCount
    await user.click(stopTts())
    expect(synth.cancelCount).toBeGreaterThan(before)
    expect(ttsState()).toHaveTextContent('Ανενεργή')
  })

  it('falls back to system voices when the speech server is not running', async () => {
    const piper = new FakePiper()
    piper.down = true
    render(<App support={makeSupport({ piper })} />)
    expect(await screen.findByTestId('piper-unavailable')).toHaveTextContent('διακομιστής')
  })

  it('choosing system voices is remembered and uses the browser voices', async () => {
    const user = userEvent.setup()
    const { piper, synth } = await renderPiper()
    await user.click(screen.getByRole('radio', { name: /Φωνές συστήματος/ }))
    await user.click(playButton())
    expect(piper.calls).toHaveLength(0)
    expect(synth.spoken.length).toBeGreaterThan(0)
    expect(JSON.parse(localStorage.getItem('pref.ttsEngine')!)).toBe('system')
  })

  it('reading recognised text aloud also uses the Piper voice', async () => {
    const user = userEvent.setup()
    const { piper } = await renderPiper()
    await user.type(transcriptBox(), 'Θέλω νερό')
    await user.click(screen.getByRole('button', { name: 'Εκφώνηση αυτού του κειμένου' }))
    expect(piper.calls[0].text).toBe('Θέλω νερό')
  })
})
