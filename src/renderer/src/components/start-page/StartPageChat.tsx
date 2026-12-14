import React from 'react'
import { StartSetupContext } from '@/app-shell/startup/automatic-guidance'
import { Plus } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHomeWorkspaces, useBots } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import { useBotGroups } from '@/lib/bot-group-list'
import { useKnownNoBot } from '@/lib/bot-known-no-bot'
import { Button } from '@/components/ui/button'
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
              {!to && startSetup ? (
                <div className="m-auto">
                  <Button type="button" variant="secondary" size="sm" onClick={startSetup}>
                    {t('quickTips.startSetup', 'Set up Knotport')}
                  </Button>
                </div>
              ) : !to && knownNoBot ? (
                <div className="flex flex-col items-start gap-3 px-2">
                  <p className="text-xs text-muted-foreground">
                    {t('start.noBot.text', 'Create a bot to start a conversation.')}
                  </p>
                  <Button type="button" size="sm" onClick={() => setNewBotOpen(true)}>
                    <Plus />
                    {t('bots.section.newBot', 'New bot')}
                  </Button>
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
        ) : null}
        {newBotOpen ? <LazyNewBotDialog open={newBotOpen} onOpenChange={setNewBotOpen} /> : null}
      </div>
    </NativeChatPaneFileDropSurface>
  )
}
