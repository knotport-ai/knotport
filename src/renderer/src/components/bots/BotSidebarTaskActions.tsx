import { useRef, useState, type FormEvent, type ReactElement, type ReactNode } from 'react'
import { ArrowUpRight, FileText, Pencil } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Tooltip, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useSharedBotHostOf } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { BOT_ITEM_LIMITS, type BotItem } from '../../../../shared/bots/bot-items'
import { openBotRowMenuFromKeyboard } from './BotChatRowMenu'
import {
  openBotSidebarTask,
  readBotSidebarTask,
  renameBotSidebarTask
} from './bot-sidebar-task-actions'

export function BotSidebarTaskActions({
  bot,
  chat,
  uid,
  label,
  className,
  children,
  tooltip,
  openHistoryFirst,
  onOpenDetails
}: {
  bot: Bot
  chat: BotChatTreeChat
  uid: string
  label: string
  className: string
  children: ReactNode
  tooltip: ReactElement
  openHistoryFirst?: boolean
  onOpenDetails: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const canRename = useSharedBotHostOf(bot.hostId) === null
  const trigger = useRef<HTMLButtonElement>(null)
  const openingRename = useRef(false)
  const [renameItem, setRenameItem] = useState<BotItem | null>(null)
  const [title, setTitle] = useState('')
  const [saving, setSaving] = useState(false)
  const renameLabel = t('bots.items.rename.action', 'Rename item')
  const failed = t('bots.items.rename.failed', "Couldn't rename this item.")
  const open = () => void openBotSidebarTask(bot, chat, uid)
  const beginRename = async (): Promise<void> => {
    openingRename.current = true
    try {
      const item = await readBotSidebarTask(bot, uid)
      setTitle(item.title)
      setRenameItem(item)
    } catch {
      toast.error(failed)
      trigger.current?.focus()
    }
  }
  const save = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    const trimmed = title.trim()
    if (!renameItem || !trimmed || saving) {
      return
    }
    if (trimmed === renameItem.title) {
      setRenameItem(null)
      return
    }
    setSaving(true)
    try {
      await renameBotSidebarTask(bot, renameItem, trimmed)
      setRenameItem(null)
    } catch {
      toast.error(failed)
    } finally {
      setSaving(false)
    }
  }
  return (
    <>
      <ContextMenu
        onOpenChange={(isOpen) => {
          if (isOpen) {
            openingRename.current = false
          }
        }}
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <ContextMenuTrigger asChild>
              <button
                ref={trigger}
                type="button"
                aria-label={label}
                aria-keyshortcuts="Shift+F10"
                data-sidebar-task={uid}
                className={className}
                onClick={openHistoryFirst ? onOpenDetails : open}
                onKeyDown={openBotRowMenuFromKeyboard}
              >
                {children}
              </button>
            </ContextMenuTrigger>
          </TooltipTrigger>
          {tooltip}
        </Tooltip>
        <ContextMenuContent
          density="sidebar"
          onCloseAutoFocus={(event) => {
            if (openingRename.current) {
              event.preventDefault()
            }
          }}
        >
          <ContextMenuItem onSelect={open}>
            <ArrowUpRight className="size-3.5" />
            {t('bots.chats.open', 'Open')}
          </ContextMenuItem>
          {canRename ? (
            <ContextMenuItem onSelect={() => void beginRename()}>
              <Pencil className="size-3.5" />
              {renameLabel}
            </ContextMenuItem>
          ) : null}
          <ContextMenuItem onSelect={onOpenDetails}>
            <FileText className="size-3.5" />
            {t('bots.items.rename.openDetails', 'Open item details')}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      <Dialog
        open={renameItem !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen && !saving) {
            setRenameItem(null)
          }
        }}
      >
        <DialogContent
          size="form"
          busy={saving}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            trigger.current?.focus()
          }}
        >
          <form className="space-y-4" onSubmit={(event) => void save(event)}>
            <DialogHeader>
              <DialogTitle>{renameLabel}</DialogTitle>
              <DialogDescription>{renameItem?.title}</DialogDescription>
            </DialogHeader>
            <Input
              aria-label={renameLabel}
              value={title}
              maxLength={BOT_ITEM_LIMITS.title}
              disabled={saving}
              onChange={(event) => setTitle(event.target.value)}
            />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => setRenameItem(null)}
              >
                {t('common.cancel', 'Cancel')}
              </Button>
              <Button type="submit" disabled={saving || !title.trim()}>
                {t('common.save', 'Save')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
