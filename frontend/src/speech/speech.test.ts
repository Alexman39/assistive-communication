import { describe, expect, it } from 'vitest'
import { chunkText, splitSentences } from './chunkText'
import { describeRecognitionError } from './recognitionErrors'
import { pickVoice, sortVoices } from './voices'
import { ENGLISH_VOICE, GREEK_VOICE } from '../test/fakes'

describe('chunkText', () => {
  it('returns nothing for blank input', () => {
    expect(chunkText('   \n ')).toEqual([])
  })

  it('keeps short text as one chunk', () => {
    expect(chunkText('Καλημέρα σας.')).toEqual(['Καλημέρα σας.'])
  })

  it('splits on the Greek question mark (U+037E) and ano teleia (U+0387)', () => {
    const text = 'Τι κάνεις; Καλά· ευχαριστώ.'
    expect(chunkText(text, 10)).toEqual(['Τι κάνεις;', 'Καλά·', 'ευχαριστώ.'])
  })

  it('recognises Greek sentence punctuation as boundaries', () => {
    expect(splitSentences('Πώς είσαι\u037E Καλά\u0387 Εσύ\u00B7 εγώ. Τέλος')).toEqual([
      'Πώς είσαι\u037E',
      'Καλά\u0387',
      'Εσύ\u00B7',
      'εγώ.',
      'Τέλος',
    ])
  })

  it('merges sentences up to the limit', () => {
    expect(chunkText('Ένα. Δύο. Τρία.', 9)).toEqual(['Ένα. Δύο.', 'Τρία.'])
  })

  it('never exceeds the max length, even for one long sentence', () => {
    const long = Array.from({ length: 80 }, (_, i) => `λέξη${i}`).join(' ')
    const chunks = chunkText(long, 50)
    expect(chunks.length).toBeGreaterThan(1)
    chunks.forEach((c) => expect(c.length).toBeLessThanOrEqual(50))
    expect(chunks.join(' ')).toBe(long)
  })

  it('prefers commas when splitting long sentences', () => {
    const chunks = chunkText('Πρώτο μέρος της πρότασης, δεύτερο μέρος της πρότασης', 30)
    expect(chunks[0]).toBe('Πρώτο μέρος της πρότασης,')
  })

  it('hard-splits a token longer than the limit', () => {
    expect(chunkText('α'.repeat(25), 10)).toEqual(['α'.repeat(10), 'α'.repeat(10), 'α'.repeat(5)])
  })
})

describe('voices', () => {
  const remoteGreek = { ...GREEK_VOICE, name: 'Google ελληνικά', voiceURI: 'g-el', localService: false }

  it('lists target-language voices first, local before network', () => {
    const { preferred, others } = sortVoices([ENGLISH_VOICE, remoteGreek, GREEK_VOICE], 'el-GR')
    expect(preferred.map((v) => v.voiceURI)).toEqual(['melina-el', 'g-el'])
    expect(others).toEqual([ENGLISH_VOICE])
  })

  it('matches el, el-GR and el_GR as the same language', () => {
    const odd = { ...GREEK_VOICE, lang: 'el_GR', voiceURI: 'x' }
    expect(sortVoices([odd], 'el').preferred).toHaveLength(1)
  })

  it('keeps an explicit choice when still available', () => {
    expect(pickVoice([GREEK_VOICE, ENGLISH_VOICE], 'el-GR', 'samantha-en')).toBe(ENGLISH_VOICE)
  })

  it('falls back to the best language match when the choice disappeared', () => {
    expect(pickVoice([GREEK_VOICE, ENGLISH_VOICE], 'el-GR', 'gone')).toBe(GREEK_VOICE)
  })

  it('returns null when no voice suits the language', () => {
    expect(pickVoice([ENGLISH_VOICE], 'el-GR')).toBeNull()
  })
})

describe('describeRecognitionError', () => {
  it('treats permission denial as fatal with recovery instructions', () => {
    const info = describeRecognitionError('not-allowed')
    expect(info.fatal).toBe(true)
    expect(info.message).toMatch(/άδεια μικροφώνου/)
  })

  it('treats no-speech as recoverable', () => {
    expect(describeRecognitionError('no-speech').fatal).toBe(false)
  })

  it('reports unknown codes without crashing', () => {
    expect(describeRecognitionError('weird').message).toContain('weird')
  })
})
