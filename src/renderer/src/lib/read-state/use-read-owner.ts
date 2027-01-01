// Who a failed read belongs to: a retry may ask again only for a screen that still shows the read.
import { useEffect, useEffectEvent, useInsertionEffect, useRef } from 'react'

/**
 * Claims `subject` while this component shows it. The claim ends with the commit that takes the subject
 * away, before the layout cleanups that commit runs, and not only with the effects after it.
 * `claim` is given a check to make at the moment of use, and returns what ends the claim; that may run
 * twice. Both must be stable, and null claims nothing.
 */
export function useReadOwner<K>(
  subject: K | null,
  claim: (subject: K, isShown: () => boolean) => () => void
): void {
  // React brings this up to date before a commit changes anything, so a child's layout cleanup, which
  // runs before this component's own, already finds the new subject.
  const shows = useEffectEvent((claimed: K): boolean => Object.is(claimed, subject))
  const end = useRef<(() => void) | null>(null)
  // On unmount React runs insertion cleanups first, and a parent's before its children's.
  useInsertionEffect(() => () => end.current?.(), [subject, claim])
  useEffect(() => {
    if (subject === null) {
      return undefined
    }
    const ended = claim(subject, () => shows(subject))
    end.current = ended
    return ended
  }, [subject, claim])
}
