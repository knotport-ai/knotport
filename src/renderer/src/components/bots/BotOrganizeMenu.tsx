import { useState } from 'react'
import {
  BrushCleaning,
  Layers,
  Search,
  Check,
  Clock,
  FolderOpen,
  Inbox,
  MessageSquare,
  Pin,
  ChevronRight,
  Undo2,
  RotateCcw
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Separator } from '@/components/ui/separator'
import { AgentQuestionIcon } from '@/components/agent/status/AgentQuestionIcon'
import { useTranslate } from '@/i18n/use-translate'
import { callBotRpc } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import { botErrorMessage } from './bot-presentation'
import { activeBotChatGroups } from '../../../../shared/bots/bot-chat-group-archive'
import { editTopics, useSidebarTopics } from './use-chat-topics'
import { openBotChats } from './open-bot-chats'

export function TopicNameForm({
  bot,
  id,
  initial = '',
  close
}: {
  bot: Bot
  id?: string
  initial?: string
  close: () => void
}) {
  const t = useTranslate()
  const [name, setName] = useState(initial)
  return (
    <form
      className="flex min-w-0 gap-1"
      onSubmit={async (event) => {
        event.preventDefault()
        if (!name.trim()) {
          return
        }
        if (
          await editTopics(bot, id ? { action: 'rename', id, name } : { action: 'create', name })
        ) {
          if (!id) {
            await editTopics(bot, { action: 'view', mode: 'topic' })
          }
          close()
        }
      }}
    >
      <Input
        density="compact"
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={80}
        aria-label={t('bots.topics.name', 'Group name')}
        placeholder={t('bots.topics.name', 'Group name')}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            close()
          }
        }}
      />
      <Button
        size="icon-xs"
        type="submit"
        disabled={!name.trim()}
        aria-label={t('bots.topics.save', 'Save group')}
      >
        <Check />
      </Button>
    </form>
  )
}

export function BotOrganizeMenu({ bot }: { bot: Bot }) {
  const t = useTranslate()
  const { data, filter, setFilter } = useSidebarTopics()
  const [open, setOpen] = useState(false)
  const [manage, setManage] = useState(false)
  const [searching, setSearching] = useState(false)
  const [busy, setBusy] = useState(false)
  const active = data.viewMode === 'topic' || filter !== 'all'
  const view = (mode: 'topic' | 'time') => editTopics(bot, { action: 'view', mode })
  async function organize() {
    setBusy(true)
    try {
      await callBotRpc(bot, 'bots.chats.group.organize', { botId: bot.id })
      setFilter('all')
      await view('topic')
      setOpen(false)
      toast.success(
        t('bots.topics.requested', 'Asked {{name}} to organize chats in Home Chat.', {
          name: bot.name
        })
      )
    } catch (error) {
      toast.error(botErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }
  const row = 'w-full justify-start'
  const modes = [
    ['time', Clock, t('bots.topics.time', 'By time')],
    ['topic', FolderOpen, t('bots.topics.topic', 'By topic')]
  ] as const
  const filters = [
    ['all', Inbox, t('bots.topics.all', 'All')],
    ['attention', AgentQuestionIcon, t('bots.topics.attention', 'Needs attention')],
    ['unread', MessageSquare, t('bots.chats.unread', 'Unread')],
    ['pinned', Pin, t('bots.topics.pinned', 'Pinned')]
  ] as const
  return (
    <Popover
      open={open}
      onOpenChange={(value) => {
        setOpen(value)
        setManage(false)
        if (value) {
          setSearching(false)
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="neutral-toggle"
          size="icon-xs"
          aria-label={t('bots.topics.menu', 'Chat organization')}
          data-bot-organize=""
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          aria-pressed={active || open}
          className="size-[22px]"
        >
          <Layers className="size-3.5" strokeWidth={1.5} />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="right"
        align="start"
        sideOffset={36}
        alignOffset={-12}
        tone="menu"
        onCloseAutoFocus={(event) => {
          if (searching) {
            event.preventDefault()
          }
        }}
        className="w-56"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="scrollbar-sleek max-h-[var(--radix-popover-content-available-height)] space-y-1 overflow-y-auto p-1">
          <Button
            variant="ghost"
            size="toolbar"
            className={row}
            onClick={() => {
              setOpen(false)
              setSearching(true)
              openBotChats(bot)
            }}
          >
            <Search />
            {t('bots.chats.all', 'All chats')}
            <ChevronRight className="ml-auto size-3.5" />
          </Button>
          <div className="flex rounded-lg bg-muted/60 p-0.5">
            {modes.map(([mode, Icon, label]) => (
              <Button
                key={mode}
                variant="neutral-segment"
                size="toolbar"
                aria-pressed={data.viewMode === mode}
                className="flex-1"
                onClick={() => void view(mode)}
              >
                <Icon className="size-3.5" />
                {label}
              </Button>
            ))}
          </div>
          <div className="px-2 pt-2 text-2xs text-muted-foreground">
            {t('bots.topics.filter', 'Filter')}
          </div>
          <div>
            {filters.map(([key, Icon, label]) => (
              <Button
                key={key}
                variant="neutral-option"
                size="toolbar"
                className={row}
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
              >
                <Icon className="size-3.5 text-current" />
                {label}
                {filter === key ? <Check className="ml-auto size-3.5" /> : null}
              </Button>
            ))}
          </div>
          <div className="px-2 py-1">
            <Separator />
          </div>
          <Button
            variant="ghost"
            size="toolbar"
            disabled={busy}
            className={row}
            onClick={() => void organize()}
          >
            <BrushCleaning className="size-3.5" strokeWidth={1.75} />
            {t('bots.topics.organize', 'Organize chats')}
          </Button>
          <Button
            variant="ghost"
            size="toolbar"
            className={row}
            aria-expanded={manage}
            onClick={() => setManage(!manage)}
          >
            <FolderOpen className="size-3.5" strokeWidth={1.75} />
            {t('bots.topics.manage', 'Manage groups')}
          </Button>
          {manage ? (
            <div className="scrollbar-sleek max-h-[var(--radix-popover-content-available-height)] space-y-1 overflow-y-auto p-1">
              {activeBotChatGroups(data.groups).map((g) => (
                <Button
                  key={g.id}
                  variant="ghost"
                  size="toolbar"
                  className={row}
                  onClick={() => {
                    void view('topic')
                    setOpen(false)
                    openBotChats(bot, g.id)
                  }}
                >
                  <span className="truncate">{g.name}</span>
                </Button>
              ))}
              <TopicNameForm bot={bot} close={() => setOpen(false)} />
            </div>
          ) : null}
          {data.canUndo ? (
            <Button
              variant="ghost"
              size="toolbar"
              className={row}
              onClick={() => void editTopics(bot, { action: 'undo' })}
            >
              <Undo2 className="size-3.5" strokeWidth={1.75} />
              {t('bots.topics.undo', 'Undo last organize')}
            </Button>
          ) : null}
          {active ? (
            <Button
              variant="ghost"
              size="toolbar"
              className={row}
              onClick={() => {
                setFilter('all')
                void view('time')
              }}
            >
              <RotateCcw className="size-3.5" strokeWidth={1.75} />
              {t('bots.topics.reset', 'Reset view')}
            </Button>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  )
}
