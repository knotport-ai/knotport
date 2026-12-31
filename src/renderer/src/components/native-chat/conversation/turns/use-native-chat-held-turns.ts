import { useCallback, useMemo, useState } from 'react'
import { noteNativeChatOpenedRun } from '../../messages/disclosure/native-chat-expanded-keys'
import { useNativeChatExpandedTurns } from '../../messages/disclosure/use-native-chat-expanded-turns'
import {
  KEPT_TRANSCRIPTS_PER_TAB,
  useNativeChatViewState
} from '../../pane/ownership/native-chat-view-memory'

export type NativeChatHeldTurns = {
  runningTurnKeys: readonly string[]
  /** The turns the reader opened, with those that ran while this view watched and have not folded. */
  expandedTurnIds: ReadonlySet<string>
  toggleTurn: (turnKey: string) => void
  /** Told as the reader opens or closes a run of a turn's steps, or one of its thoughts. */
  noteRunToggled: (turnKey: string, runId: string, open: boolean) => void
  /** Folds each turn held open here that has ended. One with a run or thought the reader opened becomes theirs
   *  instead: open until they close it, as one opened from its time bar is. */
  foldEndedTurns: () => void
}

const NO_TURNS: ReadonlySet<string> = new Set()
const NO_RUNS: ReadonlyMap<string, string> = new Map()

/** A turn's steps stay in view while it runs. Once it ends it is held open until something folds it
 *  (`useNativeChatEndedTurnFold`) or the chat is reopened. */
export function useNativeChatHeldTurns(
  transcriptKey: string,
  /** The turns at work now: a chat's one, or in a room one for each member at work. */
  runningTurnKeys: readonly string[]
): NativeChatHeldTurns {
  const opened = useNativeChatExpandedTurns(transcriptKey)
  const { expanded: openedTurnIds, toggle: toggleOpenedTurn } = opened
  // Kept with the tab, as the runs' own open state is: a view released mid-turn returns knowing them.
  const [openedRuns, setOpenedRuns] = useNativeChatViewState(
    `opened-runs:${transcriptKey}`,
    NO_RUNS,
    KEPT_TRANSCRIPTS_PER_TAB
  )
  const [held, setHeld] = useState({ transcriptKey, turns: NO_TURNS })
  let turns = held.transcriptKey === transcriptKey ? held.turns : NO_TURNS
  if (runningTurnKeys.some((turnKey) => !turns.has(turnKey))) {
    turns = new Set([...turns, ...runningTurnKeys])
  }
  if (held.transcriptKey !== transcriptKey || held.turns !== turns) {
    setHeld({ transcriptKey, turns })
  }
  const expandedTurnIds = useMemo(
    () => (turns.size === 0 ? openedTurnIds : new Set([...openedTurnIds, ...turns])),
    [openedTurnIds, turns]
  )
  const letGo = useCallback((turnKeys: readonly string[]) => {
    setHeld((current) => {
      const kept = [...current.turns].filter((turnKey) => !turnKeys.includes(turnKey))
      return kept.length === current.turns.size ? current : { ...current, turns: new Set(kept) }
    })
  }, [])
  const foldEndedTurns = (): void => {
    const ended = [...turns].filter((turnKey) => !runningTurnKeys.includes(turnKey))
    const readers = new Set(openedRuns.values())
    opened.open(ended.filter((turnKey) => readers.has(turnKey)))
    letGo(ended)
  }
  const toggleTurn = useCallback(
    (turnKey: string) => {
      const isHeld = turns.has(turnKey)
      if (isHeld) {
        letGo([turnKey])
      }
      // Closing a held turn the reader had also opened takes back both.
      if (!isHeld || openedTurnIds.has(turnKey)) {
        toggleOpenedTurn(turnKey)
      }
    },
    [letGo, openedTurnIds, toggleOpenedTurn, turns]
  )
  const noteRunToggled = useCallback(
    (turnKey: string, runId: string, open: boolean) =>
      setOpenedRuns((current) => noteNativeChatOpenedRun(current, { runId, turnKey, open })),
    [setOpenedRuns]
  )
  return { runningTurnKeys, expandedTurnIds, toggleTurn, noteRunToggled, foldEndedTurns }
}
