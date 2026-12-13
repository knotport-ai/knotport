import { useId, useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { useTranslate } from '@/i18n/use-translate'
import { callBotRpc } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { getChatClientStore } from '../people/chat-client-store'
import { usePeople } from '../people/use-people'
import { botErrorMessage } from './bot-presentation'

export function usePreviewBotEnrollment() {
  const store = getChatClientStore()
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot)
  return snapshot.status === 'ready' ? snapshot.botDirectory?.previewEnrollment : undefined
}

export function usePreviewBotPeopleForCreate(eligible: boolean) {
  const enrollment = usePreviewBotEnrollment()
  const { snapshot } = usePeople()
  const [checked, setChecked] = useState(false)
  const enabled =
    eligible &&
    enrollment !== undefined &&
    snapshot.kind === 'ready' &&
    !snapshot.devicePendingReview
  return {
    params: enabled && checked ? { previewPeople: true as const } : {},
    reset: () => setChecked(false),
    control: enabled ? <PreviewBotPeopleOptIn checked={checked} onChange={setChecked} /> : null
  }
}

function PreviewBotPeopleOptIn({
  checked,
  onChange
}: {
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  const t = useTranslate()
  const label = useId()
  const description = useId()
  return (
    <label className="flex items-start gap-2.5 px-0.5 text-sm">
      <Checkbox
        className="mt-0.5"
        checked={checked}
        onCheckedChange={(value) => onChange(value === true)}
        aria-labelledby={label}
        aria-describedby={description}
      />
      <span>
        <span id={label} className="block font-medium">
          {t('bots.previewPeople.optIn', 'Make this bot available in People')}
        </span>
        <span id={description} className="block text-xs text-muted-foreground">
          {t(
            'bots.previewPeople.description',
            'Use this new bot in direct messages and groups from this Preview installation.'
          )}
        </span>
      </span>
    </label>
  )
}

export function RemovePreviewBotPeopleAccess({ bot, disabled }: { bot: Bot; disabled: boolean }) {
  const t = useTranslate()
  const confirm = useConfirmationDialog()
  const enrollment = usePreviewBotEnrollment()
  const [pending, setPending] = useState(false)
  if (
    bot.hostId !== LOCAL_EXECUTION_HOST_ID ||
    !enrollment?.removableIds.some((id) => id === bot.id)
  ) {
    return null
  }
  const label = t('bots.previewPeople.remove', 'Remove from People')
  const remove = async () => {
    setPending(true)
    try {
      if (
        await confirm({
          title: t('bots.previewPeople.removeTitle', 'Remove this bot from People?'),
          description: t(
            'bots.previewPeople.removeDescription',
            'Its existing messages and local bot stay. People access for this bot ends permanently.'
          ),
          confirmLabel: label,
          confirmVariant: 'destructive'
        })
      ) {
        await callBotRpc(bot, 'bots.update', { botId: bot.id, updates: {}, previewPeople: false })
      }
    } catch (error) {
      toast.error(botErrorMessage(error))
    } finally {
      setPending(false)
    }
  }
  return (
    <Button
      variant="ghost-destructive"
      size="sm"
      disabled={disabled || pending}
      onClick={() => void remove()}
    >
      {label}
    </Button>
  )
}
