import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { readLocalBotCatalogStatus, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import { refreshLocalBotsForMention } from '@/lib/bot-host-refresh'
import { PreviewBotAvailabilityRows } from '../bots/PreviewBotAvailabilityRows'
import { botDirectoryMessage } from './BotDirectoryNotice'
import type { DirectChatState } from './use-direct-chat'

export type MentionDirectory = Pick<
  DirectChatState,
  | 'botDirectorySync'
  | 'botDirectoryFailure'
  | 'botDirectoryBlock'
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
  const t = useTranslate()
  const catalog = useSyncExternalStore(subscribeToBotChanges, readLocalBotCatalogStatus)
  const {
    botDirectorySync: sync,
    botDirectoryFailure: failure,
    botDirectoryOff: off,
    botDirectoryBlock: blockedBy,
    refreshBotDirectory
  } = directory
  const [retrying, setRetrying] = useState(false)
  const [unreachable, setUnreachable] = useState(false)
  const triedDirectory = useRef(false)
  const triedCatalog = useRef(false)
  const needsSync = !off && (sync === 'idle' || sync === 'failed')

  // One automatic attempt per open picker. A failed response must not start a loop.
  useEffect(() => {
    if (needsSync && !triedDirectory.current) {
      triedDirectory.current = true
      void refreshBotDirectory(false).then((ok) => setUnreachable(!ok))
    }
    if (catalog !== 'ready' && !triedCatalog.current) {
      triedCatalog.current = true
      void refreshLocalBotsForMention(false)
    }
  }, [needsSync, catalog, refreshBotDirectory])

  const retry = async () => {
    setRetrying(true)
    try {
      const [ok] = await Promise.all([
        off || (sync === 'ready' && !blockedBy) ? true : refreshBotDirectory(true),
        catalog === 'ready' ? undefined : refreshLocalBotsForMention(true)
      ])
      setUnreachable(!ok)
    } finally {
      setRetrying(false)
    }
  }

  const block = botDirectoryMessage(t, { off, blockedBy })
  const failed = sync === 'failed' || (unreachable && sync === 'idle')
  const busy = retrying || sync === 'syncing'
  const canRetry = !off && !busy && (failed || block || catalog === 'failed')
  function message() {
    if (busy) {
      return t('people.chat.botSyncing', 'Syncing your bots…')
    }
    if (block) {
      return block
    }
    if (catalog === 'failed') {
      return t('people.chat.botCatalogFailed', 'Couldn’t load bots on this computer.')
    }
    if (failed) {
      return failure === 'network'
        ? t('people.chat.botSyncOffline', 'Couldn’t sync bots. Check your connection.')
        : t('people.chat.botSyncFailed', 'Couldn’t sync bots with People.')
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
      <PreviewBotAvailabilityRows
        query={query}
        excludedIds={NO_EXCLUSIONS}
        confirmedEmpty={!status}
        retainFocus
      />
    </>
  )
}
