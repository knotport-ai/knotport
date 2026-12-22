import { useCallback } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type { BotDirectoryView } from '../../../../shared/conversations/bot-host-wire'
import type { AccountId } from '../../../../shared/conversations/people'
import { getChatClientStore } from '../people/chat-client-store'
import { BotAvailabilityStatus } from '../people/DirectBotMentionStatus'

export function GroupBotAvailability({
  directory,
  accountId,
  bots,
  empty,
  children
}: {
  directory: BotDirectoryView
  accountId: AccountId
  bots: readonly Bot[]
  empty?: boolean
  children?: React.ReactNode
}) {
  const t = useTranslate()
  // Stable across renders so the availability effect requests a pass only on state transitions.
  const refreshBotDirectory = useCallback(
    (manual: boolean) => getChatClientStore().refreshBotDirectory(accountId, manual),
    [accountId]
  )
  return (
    <BotAvailabilityStatus
      bots={bots}
      preview={Boolean(directory.previewEnrollment)}
      directory={{
        registeredLocalBotIds: directory.registeredLocalIds,
        botDirectorySync: directory.syncState,
        botDirectoryFailure: directory.failure,
        botDirectoryRetryAt: directory.retryAt,
        botDirectoryBlock: directory.blockedBy,
        botDirectoryRefusedBots: directory.refusedBots,
        botDirectoryKeyReplaceable: directory.signingKeyReplaceable,
        botDirectoryOff: directory.off,
        refreshBotDirectory
      }}
    >
      {empty ? (
        <p role="status" className="px-2 py-1.5 text-xs text-muted-foreground">
          {t('bots.search.noMatches', 'No matches')}
        </p>
      ) : (
        children
      )}
    </BotAvailabilityStatus>
  )
}
