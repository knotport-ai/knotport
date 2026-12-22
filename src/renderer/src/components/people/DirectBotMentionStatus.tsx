import { useEffect, useState, useSyncExternalStore } from 'react'
import type { Bot } from '../../../../shared/bot-types'
import { useBots } from '@/lib/bot-catalog'
import { usePreviewBotEnrollment } from '../bots/PreviewBotPeopleAccess'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { readLocalBotCatalogStatus, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import { refreshLocalBotsForMention } from '@/lib/bot-host-refresh'
import { KnotportSignInButton } from '../knotport-profiles/KnotportSignInProgress'
import { PreviewBotAvailabilityRows } from '../bots/PreviewBotAvailabilityRows'
import { botDirectoryMessage } from './BotDirectoryNotice'
import { BotRebindButton, useBotRebind } from './BotRebindAction'
import type { DirectChatState } from './use-direct-chat'

export type MentionDirectory = Partial<Pick<DirectChatState, 'registeredLocalBotIds'>> &
  Pick<
    DirectChatState,
    | 'botDirectorySync'
    | 'botDirectoryFailure'
    | 'botDirectoryRetryAt'
    | 'botDirectoryBlock'
    | 'botDirectoryRefusedBots'
    | 'botDirectoryKeyReplaceable'
    | 'botDirectoryOff'
    | 'refreshBotDirectory'
  >

const NO_EXCLUSIONS = new Set<string>()

export function DirectBotMentionStatus({
  directory,
  query
}: {
  query?: string
  directory: MentionDirectory
}) {
  const bots = useBots()
  const preview = usePreviewBotEnrollment()
  return (
    <BotAvailabilityStatus directory={directory} bots={bots} preview={Boolean(preview)}>
      <PreviewBotAvailabilityRows
        query={query}
        excludedIds={NO_EXCLUSIONS}
        confirmedEmpty
        retainFocus
      />
    </BotAvailabilityStatus>
  )
}

export function BotAvailabilityStatus({
  directory,
  bots,
  preview,
  children
}: {
  directory: MentionDirectory
  bots: readonly Pick<Bot, 'id' | 'hostId' | 'paused'>[]
  preview: boolean
  children?: React.ReactNode
}) {
  const t = useTranslate()
  const catalog = useSyncExternalStore(subscribeToBotChanges, readLocalBotCatalogStatus)
  const {
    botDirectorySync: sync,
    botDirectoryFailure: failure,
    botDirectoryRetryAt: retryAt,
    botDirectoryOff: off,
    botDirectoryBlock: blockedBy,
    refreshBotDirectory
  } = directory
  const registered = directory.registeredLocalBotIds
  const local = bots.filter((bot) => bot.hostId === 'local')
  const missingRegistration = Boolean(
    !preview &&
    sync === 'ready' &&
    registered &&
    local.some((bot) => !registered.some((id) => id === bot.id))
  )
  const missingCatalog =
    !preview && catalog === 'ready' && Boolean(registered?.length) && local.length === 0
  const [retrying, setRetrying] = useState(false)
  const failed = sync === 'failed'
  // The main process is the single source of truth for registration and owns every retry.
  // Unrecoverable local signing-key errors do not auto-trigger passes on every render.
  const wantsPass =
    !off &&
    failure !== 'signing_key_unavailable' &&
    (sync === 'idle' || missingRegistration || (failed && retryAt === null))
  useEffect(() => {
    if (wantsPass) {
      void refreshBotDirectory(false)
    }
  }, [wantsPass, refreshBotDirectory])
  const wantsCatalog = catalog !== 'ready' || missingCatalog
  useEffect(() => {
    if (wantsCatalog) {
      void refreshLocalBotsForMention(false)
    }
  }, [wantsCatalog])

  const retry = () => {
    setRetrying(true)
    return Promise.all([
      off || (sync === 'ready' && !blockedBy && !missingRegistration)
        ? undefined
        : refreshBotDirectory(true),
      catalog === 'ready' && !missingCatalog ? undefined : refreshLocalBotsForMention(true)
    ]).finally(() => {
      setRetrying(false)
    })
  }

  const notice = {
    off,
    blockedBy,
    refusedBots: directory.botDirectoryRefusedBots,
    signingKeyReplaceable: directory.botDirectoryKeyReplaceable
  }
  const block = botDirectoryMessage(t, notice)
  const rebind = useBotRebind(notice)
  const busy = retrying || rebind.pending || sync === 'syncing'
  // The server already said why it refused these bots; asking again cannot change the answer.
  const refusalExplained = blockedBy === 'host' && Boolean(notice.refusedBots?.length)
  const canRetry =
    !off &&
    !busy &&
    !refusalExplained &&
    (failed || missingRegistration || missingCatalog || block || catalog === 'failed')
  function message() {
    if (busy) {
      return t('people.chat.botSyncing', 'Syncing your bots…')
    }
    if (block) {
      return rebind.failure ?? block
    }
    if (catalog === 'failed' || missingCatalog) {
      return t('people.chat.botCatalogFailed', 'Couldn’t load bots on this computer.')
    }
    if (failed && failure === 'signing_key_unavailable') {
      return t(
        'people.chat.botSyncSigningKeyUnavailable',
        'Couldn’t unlock this computer’s signing key for cloud sync.'
      )
    }
    if (failed && failure === 'network') {
      return t('people.chat.botSyncOffline', 'Couldn’t sync bots. Check your connection.')
    }
    if (failed && failure === 'server_error') {
      return t('people.chat.botSyncServer', 'The server couldn’t sync all your bots. Try again.')
    }
    if (failed && retryAt !== null) {
      return t('people.chat.botSyncRetrying', 'Couldn’t sync bots yet. Retrying…')
    }
    if (failed) {
      return t('people.chat.botSyncFailed', 'Couldn’t sync bots with People.')
    }
    if (catalog !== 'ready') {
      return t('people.chat.botCatalogLoading', 'Loading bots…')
    }
    if (missingRegistration) {
      return t(
        'people.chat.botNotRegistered',
        'This bot hasn’t synced yet. Try again after it connects.'
      )
    }
    if (sync !== 'ready') {
      return t('people.chat.botSyncing', 'Syncing your bots…')
    }
    return null
  }

  const status = message()
  return (
    <>
      {status ? (
        <div
          role="status"
          className="flex items-center gap-2 px-2 py-1.5 text-xs text-muted-foreground"
        >
          <span>{status}</span>
          {!off && !busy && failure === 'activation_required' ? (
            <KnotportSignInButton
              size="inlineText"
              variant="link-quiet"
              className="shrink-0"
              onMouseDown={(event) => event.preventDefault()}
            >
              {t('auto.components.settings.knotportAccount.signInAgain', 'Sign in again')}
            </KnotportSignInButton>
          ) : canRetry ? (
            <Button
              type="button"
              size="inlineText"
              variant="link-quiet"
              className="shrink-0"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => void retry()}
            >
              {t('people.chat.retry', 'Retry')}
            </Button>
          ) : null}
          {!busy && rebind.action ? <BotRebindButton rebind={rebind} /> : null}
        </div>
      ) : null}
      {!status ? children : null}
    </>
  )
}
