// Renames one item from its own page.
import { useState, type FormEvent, type RefObject } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { callBotRpc } from '@/lib/bot-hosts'
import type { Bot } from '../../../../../shared/bot-types'
import { BOT_ITEM_LIMITS, type BotItem } from '../../../../../shared/bots/bot-items'
import { chatTreeRead } from '../use-bot-chat-tree'

/** Mounted while open, so each opening starts from the item's current title and version. */
export function BotItemRenameDialog({
  bot,
  item,
  returnFocusRef,
  onClose
}: {
  bot: Bot
  item: Pick<BotItem, 'uid' | 'title' | 'version'>
  /** Takes focus when the dialog closes: the menu item that opened it is gone by then. */
  returnFocusRef: RefObject<HTMLElement | null>
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [opened] = useState(item)
  const [title, setTitle] = useState(item.title)
  const [saving, setSaving] = useState(false)
  const label = t('bots.items.rename.action', 'Rename item')
  const save = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    const trimmed = title.trim()
    if (!trimmed || saving) {
      return
    }
    if (trimmed === opened.title) {
      onClose()
      return
    }
    setSaving(true)
    try {
      await callBotRpc(bot, 'bots.items.owner.rename', {
        botId: bot.id,
        item: opened.uid,
        title: trimmed,
        expectedVersion: opened.version
      })
      chatTreeRead.request({ hostId: bot.hostId, id: bot.id })
      onClose()
    } catch {
      toast.error(t('bots.items.rename.failed', "Couldn't rename this item."))
      setSaving(false)
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent
        size="form"
        busy={saving}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          returnFocusRef.current?.focus()
        }}
      >
        <form className="space-y-4" onSubmit={(event) => void save(event)}>
          <DialogHeader>
            <DialogTitle>{label}</DialogTitle>
            <DialogDescription>{opened.title}</DialogDescription>
          </DialogHeader>
          <Input
            aria-label={label}
            value={title}
            maxLength={BOT_ITEM_LIMITS.title}
            disabled={saving}
            onChange={(event) => setTitle(event.target.value)}
          />
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
              {t('common.cancel', 'Cancel')}
            </Button>
            <Button type="submit" disabled={saving || !title.trim()}>
              {t('common.save', 'Save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
