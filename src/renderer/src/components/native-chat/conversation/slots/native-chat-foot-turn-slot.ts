import type { NativeChatTranscriptSlotsInput } from './native-chat-transcript-input'
import type { NativeChatFootTurnSlot } from './native-chat-transcript-slot-types'

/** The status of the turn whose line stands at the foot; null with no such turn, or for one that
 *  settled quietly and leaves no line. */
export function nativeChatFootTurnSlot({
  footTurnKey,
  liveTurnKey,
  turnStatuses,
  isHidden,
  folds,
  usageLimits
}: Pick<NativeChatTranscriptSlotsInput, 'footTurnKey' | 'liveTurnKey' | 'turnStatuses'> & {
  isHidden: (turnKey: string) => boolean
  folds: ReadonlySet<string>
  usageLimits: ReadonlyMap<string, { usageLimitProvider: string; usageLimitTurnItemId: string }>
}): NativeChatFootTurnSlot | null {
  if (footTurnKey === undefined || isHidden(footTurnKey)) {
    return null
  }
  const status =
    turnStatuses.completedByTurn[footTurnKey] ??
    (footTurnKey === liveTurnKey ? turnStatuses.active : null)
  return status
    ? {
        turnKey: footTurnKey,
        status,
        turnFolds: folds.has(footTurnKey),
        ...(status.verdict === 'failure' ? usageLimits.get(footTurnKey) : undefined)
      }
    : null
}
