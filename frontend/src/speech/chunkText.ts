/**
 * Splits text into utterance-sized chunks at sentence boundaries.
 *
 * Rationale: Chromium's speechSynthesis has a long-standing behaviour where
 * long single utterances can stop after roughly 15 seconds on some platforms,
 * and chunking also lets the UI report progress ("part 2 of 5").
 * Greek uses ';' as a question mark and '·' (ano teleia) as a semicolon,
 * so both are treated as boundaries.
 */
export const DEFAULT_MAX_CHUNK = 200

const SENTENCE_END = /[^.!?;;··…\n]+(?:[.!?;;··…]+|\n+|$)/gu

export function chunkText(text: string, maxLength = DEFAULT_MAX_CHUNK): string[] {
  const normalised = text.replace(/[ \t]+/g, ' ').trim()
  if (!normalised) return []

  const sentences = splitSentences(normalised)

  const chunks: string[] = []
  let current = ''
  for (const sentence of sentences) {
    for (const piece of splitLong(sentence, maxLength)) {
      if (!current) current = piece
      else if (current.length + 1 + piece.length <= maxLength) current += ' ' + piece
      else {
        chunks.push(current)
        current = piece
      }
    }
  }
  if (current) chunks.push(current)
  return chunks
}

/** Splits at sentence punctuation (Latin and Greek) and newlines. */
export function splitSentences(text: string): string[] {
  return (text.match(SENTENCE_END) ?? [text]).map((s) => s.trim()).filter(Boolean)
}

/** Breaks a single over-long sentence at commas, then at spaces, then hard. */
function splitLong(sentence: string, max: number): string[] {
  if (sentence.length <= max) return [sentence]
  const out: string[] = []
  let rest = sentence
  while (rest.length > max) {
    const window = rest.slice(0, max + 1)
    let cut = Math.max(window.lastIndexOf(', '), window.lastIndexOf(','))
    if (cut <= 0) cut = window.lastIndexOf(' ')
    if (cut <= 0) cut = max
    else cut += 1
    out.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) out.push(rest)
  return out
}
