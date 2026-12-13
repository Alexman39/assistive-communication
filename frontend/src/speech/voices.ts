/**
 * Voice selection helpers. Voices are identified by voiceURI, never by array
 * index: getVoices() order is not guaranteed stable between voiceschanged
 * events (a defect in the original browser spike).
 */

export interface VoiceLike {
  name: string
  lang: string
  voiceURI: string
  localService: boolean
  default: boolean
}

export function primaryLanguage(lang: string): string {
  return lang.toLowerCase().replace('_', '-').split('-')[0]
}

export function matchesLanguage(voice: VoiceLike, lang: string): boolean {
  return primaryLanguage(voice.lang) === primaryLanguage(lang)
}

/** Voices for the target language first (local before network), then the rest by name. */
export function sortVoices<T extends VoiceLike>(voices: readonly T[], lang: string): { preferred: T[]; others: T[] } {
  const byName = (a: T, b: T) => a.name.localeCompare(b.name)
  const preferred = voices
    .filter((v) => matchesLanguage(v, lang))
    .sort((a, b) => Number(b.localService) - Number(a.localService) || byName(a, b))
  const others = voices.filter((v) => !matchesLanguage(v, lang)).sort(byName)
  return { preferred, others }
}

/** Keeps the user's choice if still available; otherwise picks the best voice for the language. */
export function pickVoice<T extends VoiceLike>(voices: readonly T[], lang: string, currentUri?: string): T | null {
  const current = currentUri ? voices.find((v) => v.voiceURI === currentUri) : undefined
  if (current) return current
  return sortVoices(voices, lang).preferred[0] ?? null
}
