import { useCallback, useSyncExternalStore } from 'react'
import type { DocumentReplica } from './document-replica'

/** The doc's text, kept current while anyone writes. */
export function useDocumentMarkdown(text: DocumentReplica['markdown']): string {
  const subscribe = useCallback(
    (refresh: () => void) => {
      text.observe(refresh)
      return () => text.unobserve(refresh)
    },
    [text]
  )
  return useSyncExternalStore(
    subscribe,
    () => text.toString(),
    () => ''
  )
}
