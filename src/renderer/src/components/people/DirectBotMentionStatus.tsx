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
import { isLocalUnpausedBot } from './direct-chat-bot-mention-resolve'
import type { DirectChatState } from './use-direct-chat'

export type MentionDirectory = Partial<Pick<DirectChatState, 'registeredLocalBotIds'>> &
  Pick<
    DirectChatState,
    | 'botDirectorySync'
    | 'botDirectoryFailure'
    | 'botDirectoryRetryAt'
    | 'botDirectoryBlock'
    | 'botDirectoryOff'
    | 'refreshBotDirectory'
  >

const NO_EXCLUSIONS = new Set<string>()

/**
 * Unobtrusive non-blocking footer note shown alongside immediately selectable local bots when
 * background cloud directory sync has a real error (for remote sharing / remote peer mentions).
 */
export function LocalFirstCloudSyncNote({
  directory
}: {
  directory: MentionDirectory
}): React.JSX.Element | null {
  const t = useTranslate()
  const [retrying, setRetrying] = useState(false)
  const {
    botDirectorySync: sync,
    botDirectoryFailure: failure,
    botDirectoryOff: off,
    botDirectoryBlock: blockedBy,
    refreshBotDirectory
  } = directory
  if (off || sync !== 'failed') {
    return null
  }
  const block = botDirectoryMessage(t, { off, blockedBy })
  const text =
    failure === 'signing_key_unavailable'
      ? t(
          'people.chat.botLocalReadySigningKey',
          'Local bots are ready. Remote sharing needs signing key access.'
        )
      : (block ??
        t(
          'people.chat.botLocalReadyCloudSyncPaused',
          'Local bots are ready. Cloud sharing will sync once reconnected.'
        ))
  const retry = async () => {
    setRetrying(true)
    try {
      await refreshBotDirectory(true)
    } finally {
      setRetrying(false)
    }
  }
  return (
    <div
      role="status"
      data-testid="local-first-cloud-sync-note"
      className="flex items-center justify-between gap-2 px-2 py-1 text-2xs text-muted-foreground"
    >
      <span className="min-w-0 leading-snug">{text}</span>
      {failure === 'activation_required' ? (
        <KnotportSignInButton
          size="inlineText"
          variant="link-quiet"
          className="shrink-0"
          onMouseDown={(event) => event.preventDefault()}
        >
          {t('auto.components.settings.knotportAccount.signInAgain', 'Sign in again')}
        </KnotportSignInButton>
      ) : !retrying ? (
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
    </div>
  )
}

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
  const localUnpaused = bots.filter((bot) => isLocalUnpausedBot(bot))
  const localFirstReady = !preview && !off && localUnpaused.length > 0
  const missingCatalog =
    !preview && catalog === 'ready' && Boolean(registered?.length) && local.length === 0
  const [retrying, setRetrying] = useState(false)
  const failed = sync === 'failed'
  // The main process is the single source of truth for registration and owns every retry.
  // Unrecoverable local signing-key errors do not auto-trigger passes on every render.
  const wantsPass =
    !off &&
    failure !== 'signing_key_unavailable' &&
    (sync === 'idle' || (failed && retryAt === null))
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

  // When local unpaused bots exist in normal mode, never block or hide them behind cloud sync.
  if (localFirstReady) {
    return (
      <>
        {children}
        <LocalFirstCloudSyncNote directory={directory} />
      </>
    )
  }

  const retry = async () => {
    setRetrying(true)
    try {
      await Promise.all([
        off || (sync === 'ready' && !blockedBy) ? undefined : refreshBotDirectory(true),
        catalog === 'ready' && !missingCatalog ? undefined : refreshLocalBotsForMention(true)
      ])
    } finally {
      setRetrying(false)
    }
  }

  const block = botDirectoryMessage(t, { off, blockedBy })
  const busy = retrying || sync === 'syncing'
  const canRetry = !off && !busy && (failed || missingCatalog || block || catalog === 'failed')
  function message() {
    if (busy) {
      return t('people.chat.botSyncing', 'Syncing your bots…')
    }
    if (block) {
      return block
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
          {canRetry ? (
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
        </div>
      ) : null}
      {!status ? children : null}
    </>
  )
}
