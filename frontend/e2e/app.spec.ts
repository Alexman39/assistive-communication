import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { installSpeechFakes } from './helpers'

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

test.describe('automated accessibility scan (axe-core)', () => {
  for (const scheme of ['light', 'dark'] as const) {
    for (const size of ['normal', 'xlarge'] as const) {
      test(`no axe violations — ${scheme}, text ${size}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme })
        await installSpeechFakes(page)
        await page.addInitScript((s) => localStorage.setItem('pref.textSize', JSON.stringify(s)), size)
        await page.goto('/')
        await page.locator('summary').click() // include the metrics panel in the scan
        const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
        expect(results.violations.map((v) => `${v.id}: ${v.nodes.length} node(s)`)).toEqual([])
      })
    }
  }
})

test('core workflow is completable by keyboard alone (AT-04 / matrix AT-01)', async ({ page }) => {
  await installSpeechFakes(page)
  await page.goto('/')

  // Skip link is the first tab stop and moves focus to main.
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: 'Μετάβαση στο κύριο περιεχόμενο' })).toBeFocused()
  await page.keyboard.press('Enter')

  // Tab forward until the record button has focus, then activate with the keyboard.
  const record = page.getByRole('button', { name: /Έναρξη ηχογράφησης/ })
  for (let i = 0; i < 15 && !(await record.evaluate((el) => el === document.activeElement)); i++) {
    await page.keyboard.press('Tab')
  }
  await expect(record).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByText('Ηχογράφηση σε εξέλιξη')).toBeVisible()

  await page.evaluate(() => (window as unknown as { __say: (t: string) => void }).__say('Χρειάζομαι βοήθεια'))
  await expect(page.getByRole('textbox', { name: /Αναγνωρισμένο κείμενο/ })).toHaveValue('Χρειάζομαι βοήθεια')

  // The Stop button replaced Start; focus it by keyboard and stop.
  const stop = page.getByRole('button', { name: /Διακοπή ηχογράφησης/ })
  await stop.focus()
  await page.keyboard.press('Space')
  await expect(page.getByText('Ανενεργό')).toBeVisible()

  const speakTranscript = page.getByRole('button', { name: 'Εκφώνηση αυτού του κειμένου' })
  await speakTranscript.focus()
  await page.keyboard.press('Enter')
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken))
    .toEqual(['Χρειάζομαι βοήθεια'])
  await expect(page.getByRole('status')).toHaveText('Η εκφώνηση ολοκληρώθηκε.')
})

test('every interactive control shows a visible focus indicator (matrix AT-02)', async ({ page }) => {
  await installSpeechFakes(page)
  await page.goto('/')
  const missing: string[] = []
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press('Tab')
    const info = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null
      if (!el || el === document.body) return null
      const s = getComputedStyle(el)
      return { name: el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 40) ?? el.tagName, outline: s.outlineStyle, width: parseFloat(s.outlineWidth) }
    })
    if (info && (info.outline === 'none' || info.width < 2)) missing.push(info.name)
  }
  expect(missing).toEqual([])
})

test('denied microphone permission shows an accessible recovery message (SRS AT-01)', async ({ page }) => {
  await installSpeechFakes(page, { startError: 'not-allowed' })
  await page.goto('/')
  await page.getByRole('button', { name: /Έναρξη ηχογράφησης/ }).click()
  await expect(page.getByRole('alert')).toContainText('άδεια μικροφώνου')
  await expect(page.getByTestId('stt-error')).toBeVisible()
  await expect(page.getByRole('button', { name: /Έναρξη ηχογράφησης/ })).toBeEnabled()
})

test('content reflows at 320 CSS px without horizontal scrolling (WCAG 1.4.10)', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await installSpeechFakes(page)
  await page.addInitScript(() => localStorage.setItem('pref.textSize', JSON.stringify('xlarge')))
  await page.goto('/')
  const { overflow, offenders } = await page.evaluate(() => {
    const cw = document.documentElement.clientWidth
    const sticksOut = (e: Element) => e.getBoundingClientRect().right > cw + 0.5
    // Innermost elements that extend past the viewport: these are what to fix when the check fails.
    const offenders = [...document.querySelectorAll('body *')]
      .filter((e) => sticksOut(e) && ![...e.children].some(sticksOut))
      .map((e) => `<${e.tagName.toLowerCase()} class="${e.getAttribute('class') ?? ''}"> "${(e.textContent ?? '').trim().slice(0, 60)}" right=${Math.round(e.getBoundingClientRect().right)}`)
    // Text can stick out of a box that itself fits (e.g. a long word): measure text too.
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const range = document.createRange()
      range.selectNodeContents(n)
      const right = Math.max(0, ...[...range.getClientRects()].map((r) => r.right))
      if (right > cw + 0.5) offenders.push(`text in <${n.parentElement?.tagName.toLowerCase()} class="${n.parentElement?.getAttribute('class') ?? ''}"> "${(n.textContent ?? '').trim().slice(0, 60)}" right=${Math.round(right)}`)
    }
    return { overflow: document.documentElement.scrollWidth - cw, offenders }
  })
  expect(overflow, `elements wider than the 320 px viewport:\n${offenders.join('\n')}`).toBeLessThanOrEqual(0)
})

test('probe: real engine availability in this Chromium build (informational)', async ({ page }, testInfo) => {
  await page.goto('/')
  const probe = await page.evaluate(async () => {
    const voices = await new Promise<SpeechSynthesisVoice[]>((resolve) => {
      const v = speechSynthesis.getVoices()
      if (v.length) return resolve(v)
      speechSynthesis.addEventListener('voiceschanged', () => resolve(speechSynthesis.getVoices()), { once: true })
      setTimeout(() => resolve(speechSynthesis.getVoices()), 2000)
    })
    const w = window as unknown as Record<string, unknown>
    return {
      userAgent: navigator.userAgent,
      speechRecognition: Boolean(w.SpeechRecognition || w.webkitSpeechRecognition),
      secureContext: isSecureContext,
      voiceCount: voices.length,
      greekVoices: voices.filter((v) => v.lang.toLowerCase().startsWith('el')).map((v) => `${v.name} (${v.lang})`),
    }
  })
  const report = { ...probe, browserVersion: page.context().browser()?.version(), note: 'userAgent is the Playwright device preset, not the real browser; use browserVersion' }
  await testInfo.attach('engine-probe.json', { body: JSON.stringify(report, null, 2), contentType: 'application/json' })
  console.log('ENGINE PROBE', JSON.stringify(report))
  expect(probe.secureContext).toBe(true)
})

test.describe('local Whisper engine (API mocked; real MediaRecorder + fake microphone)', () => {
  test('records real audio, uploads it, and shows the transcript', async ({ page }) => {
    await installSpeechFakes(page, { engine: 'whisper' })
    let upload: { bytes: number; type: string; language: string | null } | null = null
    await page.route('**/api/health', (r) => r.fulfill({ json: { status: 'ok', model: 'small', loaded: true } }))
    await page.route('**/api/stt', async (r) => {
      const body = r.request().postDataBuffer() ?? Buffer.alloc(0)
      const text = body.toString('latin1')
      upload = {
        bytes: body.length,
        type: /Content-Type: (audio\/[^\r\n]+)/.exec(text)?.[1] ?? '',
        language: /name="language"\r\n\r\n([^\r\n]+)/.exec(text)?.[1] ?? null,
      }
      await r.fulfill({ json: { text: 'Καλημέρα σας', language: 'el', audio_duration_s: 1.5, processing_ms: 900, model: 'small' } })
    })
    await page.goto('/')
    await page.getByRole('button', { name: /Έναρξη ηχογράφησης/ }).click()
    await expect(page.getByText('Ηχογράφηση σε εξέλιξη')).toBeVisible()
    await page.waitForTimeout(1500)
    await page.getByRole('button', { name: /Διακοπή ηχογράφησης/ }).click()
    await expect(page.getByRole('textbox', { name: /Αναγνωρισμένο κείμενο/ })).toHaveValue('Καλημέρα σας')
    expect(upload).not.toBeNull()
    expect(upload!.bytes).toBeGreaterThan(2000) // ~1.5 s of opus audio, not an empty blob
    expect(upload!.type).toMatch(/^audio\/webm/)
    expect(upload!.language).toBe('el-GR')
  })

  test('microphone check with the real recorder: hears the fake mic, offers playback, no axe violations', async ({ page }) => {
    await installSpeechFakes(page, { engine: 'whisper' })
    await page.route('**/api/health', (r) => r.fulfill({ json: { status: 'ok', model: 'small', loaded: true } }))
    await page.goto('/')
    const mic = page.getByRole('combobox', { name: 'Μικρόφωνο' })
    await expect(mic).toBeVisible()
    await page.getByRole('button', { name: /Δοκιμή μικροφωνίου/ }).click()
    await expect(page.getByRole('meter', { name: 'Στάθμη ήχου' })).toBeVisible()
    // Chrome's fake device plays a periodic beep, so real Web Audio level measurement must detect it.
    await expect(page.getByTestId('mic-test-result')).toContainText('Ο ήχος ανιχνεύθηκε', { timeout: 8000 })
    await expect(page.getByTestId('mic-test-playback')).toHaveAttribute('src', /^blob:/)
    // After permission, the device list shows real names.
    await expect(mic.locator('option')).not.toHaveCount(1)
    const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.length} node(s)`)).toEqual([])
  })

  test('server down: instructions shown, recording blocked, no axe violations', async ({ page }) => {
    await installSpeechFakes(page, { engine: 'whisper' })
    await page.route('**/api/**', (r) => r.fulfill({ status: 502, body: '' }))
    await page.goto('/')
    await expect(page.getByTestId('whisper-down')).toBeVisible()
    await expect(page.getByRole('button', { name: /Έναρξη ηχογράφησης/ })).toBeDisabled()
    const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.length} node(s)`)).toEqual([])
  })
})

test.describe('local Piper voice (API mocked; real <audio> playback)', () => {
  /** 0.4 s of silence as a valid 16-bit mono WAV. */
  function silentWav(seconds = 0.4, rate = 22050) {
    const n = Math.round(seconds * rate)
    const b = Buffer.alloc(44 + n * 2)
    b.write('RIFF', 0)
    b.writeUInt32LE(36 + n * 2, 4)
    b.write('WAVEfmt ', 8)
    b.writeUInt32LE(16, 16)
    b.writeUInt16LE(1, 20)
    b.writeUInt16LE(1, 22)
    b.writeUInt32LE(rate, 24)
    b.writeUInt32LE(rate * 2, 28)
    b.writeUInt16LE(2, 32)
    b.writeUInt16LE(16, 34)
    b.write('data', 36)
    b.writeUInt32LE(n * 2, 40)
    return b
  }

  test('speaks through the local voice, finishes, and passes axe', async ({ page }) => {
    await installSpeechFakes(page)
    await page.addInitScript(() => localStorage.removeItem('pref.ttsEngine'))
    let request: { text: string; language: string; rate: number } | null = null
    await page.route('**/api/tts/voices', (r) =>
      r.fulfill({ json: { voices: [{ id: 'el_GR-joy-medium', language: 'el-GR', quality: 'medium' }] } }),
    )
    await page.route('**/api/tts', async (r) => {
      request = r.request().postDataJSON()
      await r.fulfill({ status: 200, contentType: 'audio/wav', body: silentWav() })
    })
    await page.goto('/')
    await expect(page.getByTestId('piper-active')).toContainText('el_GR-joy-medium')
    await expect(page.getByRole('radio', { name: /Ελληνική φωνή Piper/ })).toBeChecked()
    const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.length} node(s)`)).toEqual([])

    await page.getByRole('button', { name: /Αναπαραγωγή/ }).click()
    await expect(page.getByTestId('status')).toContainText('Η εκφώνηση ολοκληρώθηκε', { timeout: 5000 })
    await expect(page.getByTestId('tts-state')).toContainText('Ανενεργή')
    expect(request).toMatchObject({ language: 'el-GR', rate: 1 })
    expect(request!.text.length).toBeGreaterThan(0)
  })
})
