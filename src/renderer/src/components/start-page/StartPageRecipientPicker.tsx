import React from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList
} from '@/components/ui/command'
import type { Bot } from '../../../../shared/bot-types'
import { conversationName, type StartConversation } from './start-page-conversations'
import { StartConversationFace } from './StartConversationFace'

// A filter shows once the list no longer fits at a glance, as the bot pickers' does.
const FILTER_FROM = 10

export type StartPagePersonRecipient = {
  id: string
  name: string
  avatar?: React.ReactNode
  onSelect: () => void
}

const NO_PEOPLE: readonly StartPagePersonRecipient[] = []

/** Who the composer writes to: a small card of bots, groups, and signed-in people anchored to the name. */
export function StartPageRecipientPicker({
  to,
  entries,
  bots,
  people = NO_PEOPLE,
  onPick,
  onPickedClose
}: {
  to: StartConversation
  entries: readonly StartConversation[]
  bots: readonly Bot[]
  people?: readonly StartPagePersonRecipient[]
  onPick: (entry: StartConversation) => void
  onPickedClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = React.useState(false)
  const picked = React.useRef(false)
  const botEntries = entries.filter((entry) => entry.kind === 'bot')
  const groupEntries = entries.filter((entry) => entry.kind === 'group')
  const item = (entry: StartConversation): React.JSX.Element => (
    <CommandItem
      key={entry.id}
      value={entry.id}
      keywords={[conversationName(entry)]}
      data-checked={entry.id === to.id}
      onSelect={() => {
        picked.current = true
        setOpen(false)
        onPick(entry)
      }}
    >
      <StartConversationFace entry={entry} bots={bots} className="size-5" />
      <span className="min-w-0 flex-1 truncate">{conversationName(entry)}</span>
      <Check className={cn('size-4 shrink-0', entry.id === to.id ? 'opacity-100' : 'opacity-0')} />
    </CommandItem>
  )
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="menu-launch"
          className="max-w-full min-w-0"
          aria-label={t('start.recipient.change', 'Send to {{name}}. Change', {
            name: conversationName(to)
          })}
        >
          <StartConversationFace entry={to} bots={bots} className="size-5" />
          <span className="min-w-0 truncate font-medium">{conversationName(to)}</span>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        tone="menu"
        className="flex max-h-(--radix-popover-content-available-height) w-72 flex-col"
        onCloseAutoFocus={(event) => {
          if (picked.current) {
            picked.current = false
            event.preventDefault()
            onPickedClose()
          }
        }}
      >
        <Command className="min-h-0 flex-1" label={t('start.recipient.label', 'Send to')}>
          {entries.length + people.length >= FILTER_FROM ? (
            <CommandInput
              wrapperClassName="shrink-0"
              placeholder={t('start.recipient.filter', 'Find a bot or group')}
            />
          ) : null}
          <CommandList className="min-h-0 flex-1">
            <CommandEmpty>
              {t('start.recipient.noMatch', 'No bot or group by that name.')}
            </CommandEmpty>
            <CommandGroup heading={t('start.recipient.bots', 'Bots')}>
              {botEntries.map(item)}
            </CommandGroup>
            {groupEntries.length > 0 ? (
              <CommandGroup heading={t('start.recipient.groups', 'Groups')}>
                {groupEntries.map(item)}
              </CommandGroup>
            ) : null}
            {people.length > 0 ? (
              <CommandGroup heading={t('people.section.title', 'People')}>
                {people.map((person) => (
                  <CommandItem
                    key={person.id}
                    value={`contact-${person.id}`}
                    keywords={[person.name]}
                    onSelect={() => {
                      setOpen(false)
                      person.onSelect()
                    }}
                  >
                    {person.avatar}
                    <span className="min-w-0 flex-1 truncate">{person.name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
