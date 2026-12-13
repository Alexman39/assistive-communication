import { useCallback, useRef, useState } from 'react'

export type Politeness = 'polite' | 'assertive'

/**
 * Drives two persistent live regions (polite status, assertive alert).
 * The region is emptied and re-filled on the next tick so that repeating
 * the same message is announced again by screen readers.
 */
export function useAnnouncer() {
  const [polite, setPolite] = useState('Έτοιμο.')
  const [assertive, setAssertive] = useState('')
  const timers = useRef<number[]>([])

  const announce = useCallback((message: string, level: Politeness = 'polite') => {
    const set = level === 'assertive' ? setAssertive : setPolite
    set('')
    if (level === 'polite') setAssertive('')
    timers.current.push(window.setTimeout(() => set(message), 60))
  }, [])

  return { polite, assertive, announce }
}

export type Announce = ReturnType<typeof useAnnouncer>['announce']
