import type { ComponentProps } from 'react'
import { NativeChatTurnFoot } from './NativeChatTurnFoot'
import { useNativeChatLiveFoot } from './use-native-chat-live-foot'

/** The status line under the transcript: the live turn's, or that of the turn that just ended here. */
export function NativeChatTranscriptFoot({
  live,
  turnStatus,
  settled,
  ...line
}: Omit<ComponentProps<typeof NativeChatTurnFoot>, 'live'> & {
  live: Omit<Parameters<typeof useNativeChatLiveFoot>[0], 'turnStatus'>
  turnStatus: Parameters<typeof useNativeChatLiveFoot>[0]['turnStatus']
}): React.JSX.Element | null {
  const liveFoot = useNativeChatLiveFoot({ ...live, turnStatus })
  const settledFoot = live.working ? null : settled
  return liveFoot || settledFoot ? (
    <NativeChatTurnFoot live={liveFoot} settled={settledFoot} {...line} />
  ) : null
}
