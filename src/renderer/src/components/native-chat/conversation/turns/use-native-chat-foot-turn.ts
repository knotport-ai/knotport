import { useCallback, useMemo, useState } from 'react'
import { useNativeChatExpandedTurns } from '../../messages/disclosure/use-native-chat-expanded-turns'

export type NativeChatFootTurn = {
  /** The turn whose status stands at the foot of the transcript instead of under its prompt. */
  turnKey: string | undefined
  /** The transcript's opened turns, with the foot's own while the reader leaves it open. */
  expandedTurnIds: ReadonlySet<string>
  toggleTurn: (turnKey: string) => void
}

/** A running turn's status stands at its foot and stays there once it ends, its steps still in view,
 *  until the next turn begins or the chat is reopened; then it is a bar under its prompt like the rest. */
export function useNativeChatFootTurn({
  transcriptKey,
  working,
  liveTurnKey,
  latestTurnKey
}: {
  transcriptKey: string
  working: boolean
  liveTurnKey: string | undefined
  latestTurnKey: string | undefined
}): NativeChatFootTurn {
  const [openedTurnIds, toggleOpenedTurn] = useNativeChatExpandedTurns(transcriptKey)
  const [held, setHeld] = useState<{
    transcriptKey: string
    turnKey: string
    closed: boolean
  } | null>(null)
  let current = held
  if (working && liveTurnKey !== undefined) {
    if (held?.transcriptKey !== transcriptKey || held.turnKey !== liveTurnKey) {
      current = { transcriptKey, turnKey: liveTurnKey, closed: false }
    }
  } else if (
    held !== null &&
    (held.transcriptKey !== transcriptKey ||
      (latestTurnKey !== undefined && held.turnKey !== latestTurnKey))
  ) {
    current = null
  }
  if (current !== held) {
    setHeld(current)
  }
  const turnKey = current?.turnKey
  const closed = current?.closed === true
  const expanded = useMemo(
    () =>
      turnKey === undefined || closed || openedTurnIds.has(turnKey)
        ? openedTurnIds
        : new Set([...openedTurnIds, turnKey]),
    [closed, openedTurnIds, turnKey]
  )
  const toggleTurn = useCallback(
    (key: string) => {
      if (key === turnKey && !openedTurnIds.has(key)) {
        setHeld((turn) => (turn ? { ...turn, closed: !turn.closed } : turn))
        return
      }
      toggleOpenedTurn(key)
    },
    [openedTurnIds, toggleOpenedTurn, turnKey]
  )
  return { turnKey, expandedTurnIds: expanded, toggleTurn }
}
