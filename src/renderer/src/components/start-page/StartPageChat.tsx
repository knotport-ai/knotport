import React from 'react'
import { StartSetupContext } from '@/app-shell/startup/automatic-guidance'
import { Plus } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { refreshBots, useBotHomeWorkspaces, useBots } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import { useBotGroups } from '@/lib/bot-group-list'
import { useBotCatalogLoadFailed, useKnownNoBot } from '@/lib/bot-known-no-bot'
import { EmptyState } from '@/components/ui/EmptyState'
import { StartPageWireframe } from '@/components/ui/EmptyStateWireframes'
import { Skeleton } from '@/components/ui/skeleton'
import { DuotoneAlertTriangle } from '@/components/icons/duotone-icons'
import { getHostKeyedBotSidebarEntries } from '@/components/bots/bot-sidebar-entry-keys'
import { LazyNewBotDialog } from '@/components/bots/lazy-bot-dialogs'
import { NativeChatPaneFileDropSurface } from '@/components/native-chat/attachments/intake/NativeChatPaneFileDropSurface'
import { NATIVE_CHAT_APPEARANCE_ROOT_CLASS } from '@/components/native-chat/appearance/native-chat-appearance-style'
import { useNativeChatStoreAppearanceStyle } from '@/components/native-chat/appearance/use-native-chat-store-appearance-style'
import type { NativeChatComposerHandle } from '@/components/native-chat/composer/native-chat-composer-types'
import {
  NativeChatDock,
  NativeChatDockTranscript
} from '@/components/native-chat/pane/dock/NativeChatDock'
import { cn } from '@/lib/class-names'
import {
  conversationActiveAt,
  defaultStartRecipient,
  type StartConversation
} from './start-page-conversations'
import { StartPageComposer } from './StartPageComposer'
import { StartPageRecipientPicker } from './StartPageRecipientPicker'

export function StartPageChat({
  preflight = null
}: {
  preflight?: React.ReactNode
} = {}): React.JSX.Element {
  const t = useTranslate()
  const pinnedBotIds = useAppStore((state) => state.pinnedBotIds)
  const startSetup = React.useContext(StartSetupContext)
  const appearance = useNativeChatStoreAppearanceStyle()
  const bots = useBots()
  const groups = useBotGroups()
  const homes = useBotHomeWorkspaces(bots, groups)
  const entries = React.useMemo(
    () => getHostKeyedBotSidebarEntries(bots, groups, homes),
    [bots, groups, homes]
  )
  const knownNoBot = useKnownNoBot(true)
  const botCatalogFailed = useBotCatalogLoadFailed(true)
  const [retryingBots, setRetryingBots] = React.useState(false)
  const composerRef = React.useRef<NativeChatComposerHandle>(null)
  const [pickedId, setPickedId] = React.useState<string | null>(null)
  const to: StartConversation | null =
    entries.find((entry) => entry.id === pickedId) ?? defaultStartRecipient(entries, pinnedBotIds)
  const hasConversationActivity = entries.some((entry) => conversationActiveAt(entry) !== null)
  const [newBotOpen, setNewBotOpen] = React.useState(false)

  return (
    <NativeChatPaneFileDropSurface className="absolute inset-0 flex min-h-0 min-w-0">
      <div
        data-start-page=""
        data-native-chat-root="true"
        data-native-chat-scheme={appearance.colorScheme}
        className={cn(
          NATIVE_CHAT_APPEARANCE_ROOT_CLASS,
          'relative flex h-full min-h-0 min-w-0 w-full flex-col [container-type:size]'
        )}
        style={appearance}
      >
        <NativeChatDockTranscript>
          <div className="scrollbar-sleek min-h-0 flex-1 overflow-x-clip overflow-y-auto px-3 sm:px-4">
            <div className="mx-auto flex min-h-full w-full max-w-(--chat-content-max-width) flex-col gap-7 pt-6 pb-2">
              {!to && botCatalogFailed ? (
                <div className="m-auto flex flex-1 flex-col">
                  <EmptyState
                    size="page"
                    kind="failed"
                    picture={<DuotoneAlertTriangle size={48} />}
                    title={t('emptyState.startPage.loadFailed', 'Couldn’t load bots')}
                    description={t(
                      'emptyState.startPage.loadFailedDescription',
                      'Knotport couldn’t read your bots. Nothing was lost.'
                    )}
                    secondaryAction={{
                      label: t('emptyState.retry', 'Try again'),
                      retry: true,
                      busy: retryingBots,
                      onClick: () => {
                        setRetryingBots(true)
                        void refreshBots().finally(() => setRetryingBots(false))
                      }
                    }}
                    surfaceVar="var(--chat-canvas)"
                  />
                </div>
              ) : !to && knownNoBot && startSetup ? (
                <div className="m-auto flex flex-1 flex-col">
                  <EmptyState
                    size="page"
                    kind="first-use"
                    picture={<StartPageWireframe />}
                    title={t('emptyState.startPage.noBots', 'No bots yet')}
                    description={t(
                      'emptyState.startPage.noBotsDescription',
                      'Create a bot to start a conversation.'
                    )}
                    primaryAction={{
                      label: t('quickTips.startSetup', 'Set up Knotport'),
                      onClick: startSetup
                    }}
                    surfaceVar="var(--chat-canvas)"
                  />
                </div>
              ) : !to && knownNoBot ? (
                <div className="m-auto flex flex-1 flex-col">
                  <EmptyState
                    size="page"
                    kind="first-use"
                    picture={<StartPageWireframe />}
                    title={t('emptyState.startPage.noBots', 'No bots yet')}
                    description={t(
                      'emptyState.startPage.noBotsDescription',
                      'Create a bot to start a conversation.'
                    )}
                    primaryAction={{
                      label: t('bots.section.newBot', 'New bot'),
                      icon: <Plus className="size-3.5" aria-hidden />,
                      onClick: () => setNewBotOpen(true)
                    }}
                    surfaceVar="var(--chat-canvas)"
                  />
                </div>
              ) : null}
              {preflight ? <div className="mt-auto">{preflight}</div> : null}
            </div>
          </div>
        </NativeChatDockTranscript>
        {to ? (
          <NativeChatDock keepFloatingTerminalTriggerClear>
            <div className="px-3 sm:px-4">
              <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-wrap items-center gap-x-2 gap-y-1.5">
                <StartPageRecipientPicker
                  to={to}
                  entries={entries}
                  bots={bots}
                  onPick={(entry) => setPickedId(entry.id)}
                  onPickedClose={() => composerRef.current?.focus({ caretAtEnd: true })}
                />
                {!hasConversationActivity ? (
                  <p className="px-2 text-xs text-muted-foreground">
                    {t('start.composer.hint', 'Send a quick question or start a conversation.')}
                  </p>
                ) : null}
              </div>
            </div>
            <StartPageComposer to={to} bots={bots} composerRef={composerRef} />
          </NativeChatDock>
        ) : !botCatalogFailed && !knownNoBot ? (
          <NativeChatDock keepFloatingTerminalTriggerClear>
            <div
              className="px-3 pb-4 sm:px-4"
              role="status"
              aria-busy="true"
              aria-label={t('emptyState.startPage.loadingBots', 'Loading bots')}
            >
              <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-2.5">
                <div className="flex items-center gap-2.5 px-1">
                  <div className="flex items-center gap-2 rounded-full bg-surface-raised px-2.5 py-1.5 shadow-surface-raised">
                    <Skeleton shape="pill" className="size-5" />
                    <Skeleton className="h-3 w-28" />
                  </div>
                  <Skeleton className="h-3 w-48" />
                </div>
                <div className="flex flex-col gap-3 rounded-2xl bg-surface-raised p-4 shadow-surface-raised">
                  <Skeleton className="h-3.5 w-64" />
                  <Skeleton className="h-3 w-40" />
                  <div className="mt-2 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Skeleton shape="control" className="size-7" />
                      <Skeleton shape="control" className="h-7 w-24" />
                    </div>
                    <Skeleton shape="pill" className="size-7" />
                  </div>
                </div>
              </div>
            </div>
          </NativeChatDock>
        ) : null}
        {newBotOpen ? <LazyNewBotDialog open={newBotOpen} onOpenChange={setNewBotOpen} /> : null}
      </div>
    </NativeChatPaneFileDropSurface>
  )
}
