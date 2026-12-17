import type { Page } from '@playwright/test'

/**
 * Replaces the browser's speech engines with scripted fakes so the UI flow
 * can be exercised deterministically in CI. Real-engine behaviour is
 * measured separately (evaluation/) because it needs a human
 * speaker and a real microphone.
 */
export async function installSpeechFakes(
  page: Page,
  opts: { startError?: string; engine?: 'browser' | 'whisper' } = {},
) {
  await page.addInitScript(
    (engine) => localStorage.setItem('pref.sttEngine', JSON.stringify(engine)),
    opts.engine ?? 'browser',
  )
  // Speech output goes to the faked system voices, not the local Piper voice: otherwise the
  // result would depend on whether a real speech service happens to be running.
  await page.addInitScript(() => localStorage.setItem('pref.ttsEngine', JSON.stringify('system')))
  await page.addInitScript((startError) => {
    type Handler = ((e?: unknown) => void) | null
    const w = window as unknown as Record<string, unknown>
    class FakeRecognition {
      lang = ''
      continuous = false
      interimResults = false
      maxAlternatives = 1
      onstart: Handler = null
      onend: Handler = null
      onspeechend: Handler = null
      onresult: Handler = null
      onerror: Handler = null
      start() {
        w.__rec = this
        setTimeout(() => {
          if (startError) {
            this.onerror?.({ error: startError })
            this.onend?.()
          } else this.onstart?.()
        }, 10)
      }
      stop() {
        setTimeout(() => this.onend?.(), 10)
      }
      abort() {
        this.stop()
      }
    }
    w.SpeechRecognition = FakeRecognition
    w.__say = (text: string) => {
      const rec = w.__rec as FakeRecognition
      const result = Object.assign([{ transcript: text, confidence: 0.9 }], { isFinal: true })
      rec.onspeechend?.()
      rec.onresult?.({ resultIndex: 0, results: [result] })
    }

    const spoken: string[] = []
    w.__spoken = spoken
    const voice = { name: 'Test Greek', lang: 'el-GR', voiceURI: 'test-el', localService: true, default: true }
    const synth = {
      getVoices: () => [voice],
      addEventListener() {},
      removeEventListener() {},
      cancel() {},
      pause() {},
      resume() {},
      speak(u: { text: string; onstart?: () => void; onend?: () => void }) {
        spoken.push(u.text)
        setTimeout(() => u.onstart?.(), 5)
        setTimeout(() => u.onend?.(), 20)
      },
    }
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true })
    // Real utterances reject non-native voice objects, so fake the utterance too.
    w.SpeechSynthesisUtterance = class {
      lang = ''
      rate = 1
      voice: unknown = null
      onstart: Handler = null
      onend: Handler = null
      onerror: Handler = null
      constructor(public text: string) {}
    }
  }, opts.startError ?? null)
}
