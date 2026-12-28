import { useCallback } from 'react'
import {
  KEPT_TRANSCRIPTS_PER_TAB,
  useNativeChatViewState
} from '../../pane/ownership/native-chat-view-memory'
import { toggleNativeChatExpandedKey } from './native-chat-expanded-keys'

const NO_EXPANDED_TURNS: ReadonlySet<string> = new Set()

export type NativeChatExpandedTurns = {
  /** A transcript's turns the reader opened, kept with its chat tab so a released view returns with them open. */
  expanded: ReadonlySet<string>
  toggle: (turnKey: string) => void
  open: (turnKeys: readonly string[]) => void
}

export function useNativeChatExpandedTurns(transcriptKey: string): NativeChatExpandedTurns {
  const [expanded, setExpanded] = useNativeChatViewState(
    `expanded-turns:${transcriptKey}`,
    NO_EXPANDED_TURNS,
    KEPT_TRANSCRIPTS_PER_TAB
  )
  const toggle = useCallback(
    (turnKey: string) => setExpanded((current) => toggleNativeChatExpandedKey(current, turnKey)),
    [setExpanded]
  )
  const open = useCallback(
    (turnKeys: readonly string[]) =>
      setExpanded((current) =>
        turnKeys
          .filter((turnKey) => !current.has(turnKey))
          .reduce<ReadonlySet<string>>(toggleNativeChatExpandedKey, current)
      ),
    [setExpanded]
  )
  return { expanded, toggle, open }
}
