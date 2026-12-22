import { useContext, useState } from 'react'
import { isMacUserAgent } from '@/app-shell/platform/user-agent-platform'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { BotDirectoryNoticeStatus } from './BotDirectoryNotice'
import { getChatClientStore } from './chat-client-store'

type BotRebind = {
  /** `replace-key` also starts a new identity for this computer. Both ask first. */
  action: 'reclaim' | 'replace-key' | null
  pending: boolean
  /** Shown in place of the notice after an attempt that changed nothing. */
  failure: string | null
  run: () => Promise<void>
}

function useRebindKeyLabel(): string {
  const t = useTranslate()
  return isMacUserAgent()
    ? t('people.chat.rebindBotsToMac', 'Rebind bots to this Mac')
    : t('people.chat.rebindBotsToComputer', 'Rebind bots to this computer')
}

function useReclaimLabel(): string {
  const t = useTranslate()
  return isMacUserAgent()
    ? t('people.chat.rebindToMac', 'Rebind to this Mac')
    : t('people.chat.rebindToComputer', 'Rebind to this computer')
}

/** Held by the notice, not the button: a pass in progress hides the button but not its outcome. */
export function useBotRebind({
  off,
  blockedBy,
  refusedBots,
  signingKeyReplaceable
}: BotDirectoryNoticeStatus): BotRebind {
  const t = useTranslate()
  const keyLabel = useRebindKeyLabel()
  const reclaimLabel = useReclaimLabel()
  const confirm = useContext(ConfirmationDialogContext)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  let action: BotRebind['action'] = null
  if (!off && blockedBy === 'host') {
    const movable = refusedBots?.some((bot) => bot.reason === 'other_host_offline')
    action = movable ? 'reclaim' : null
  } else if (!off && !blockedBy && signingKeyReplaceable) {
    action = 'replace-key'
  }

  const run = async (): Promise<void> => {
    if (!action || pending) {
      return
    }
    const store = getChatClientStore()
    const asked = store.getSnapshot()
    const replaceKey = action === 'replace-key'
    const confirmed = await confirm?.({
      title: t('people.chat.rebindBotsTitle', 'Rebind your bots to this computer?'),
      description: replaceKey
        ? t(
            'people.chat.rebindBotsDescription',
            'The saved key that links your bots to this computer can’t be read. If your system asked for keychain access, allow it and retry first. Rebinding creates a new key and moves your bots to it. You may need to sign in again.'
          )
        : t(
            'people.chat.rebindOfflineBotsDescription',
            'The other computer may only be asleep. Rebinding moves its bots here and stops any unfinished runs. They stay in their groups and chats.'
          ),
      confirmLabel: replaceKey ? keyLabel : reclaimLabel,
      aboveMenus: true
    })
    if (!confirmed) {
      return
    }
    setPending(true)
    setFailed(false)
    // The account that was asked: the main process refuses if another one signed in meanwhile.
    const moved = asked.status === 'ready' && (await store.rebindBots(asked.accountId, replaceKey))
    setPending(false)
    setFailed(!moved)
  }

  return {
    action,
    pending,
    failure:
      failed && action
        ? t('people.chat.rebindBotsFailed', 'Couldn’t rebind your bots. Try again.')
        : null,
    run
  }
}

export function BotRebindButton({ rebind }: { rebind: BotRebind }): React.JSX.Element {
  const keyLabel = useRebindKeyLabel()
  const reclaimLabel = useReclaimLabel()
  return (
    <Button
      type="button"
      size="inlineText"
      variant="link-quiet"
      className="shrink-0"
      disabled={rebind.pending}
      // Keep the composer focused so the mention picker stays open.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => void rebind.run()}
    >
      {rebind.action === 'replace-key' ? keyLabel : reclaimLabel}
    </Button>
  )
}
