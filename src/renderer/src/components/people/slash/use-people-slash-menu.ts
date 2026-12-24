// The People and group `/` palette's state: which rows the draft shows, the highlighted one, and what
// the keys do. Running a command is the caller's; this only says which one, with what argument.
import { useCallback, useMemo, useState } from 'react'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import {
  filterPeopleSlashCommands,
  matchPeopleSlashArgument,
  matchPeopleSlashTrigger,
  peopleSlashAliasMatch,
  peopleSlashAvailability,
  peopleSlashCommandsFor,
  peopleSlashHasNoBots,
  type PeopleSlashAvailability,
  type PeopleSlashChatKind,
  type PeopleSlashCommandDefinition,
  type PeopleSlashCommandId,
  type PeopleSlashContext
} from '../../../../../shared/conversations/people-slash-commands'

/** Two Bots a discussion can run between: one of yours, and one of someone else's. */
export type PeopleSlashDiscussPair = {
  key: string
  from: { botId: string; name: string; hostId: ExecutionHostId }
  to: { botId: string; name: string; ownerName: string }
}

export type PeopleSlashNote = 'add-bot' | 'no-match' | 'needs-topic' | 'needs-title'

export type PeopleSlashRow =
  | { kind: 'heading'; key: string; heading: 'bots' | 'thisChat' | 'thisGroup' | 'discussBetween' }
  | {
      kind: 'command'
      key: string
      command: PeopleSlashCommandDefinition
      availability: PeopleSlashAvailability
      alias: string | null
    }
  | { kind: 'pair'; key: string; pair: PeopleSlashDiscussPair }
  | { kind: 'note'; key: string; note: PeopleSlashNote; query?: string }

export type PeopleSlashRun = (
  id: PeopleSlashCommandId,
  argument: string,
  pair: PeopleSlashDiscussPair | null
) => void

/** The parts of a key press the menu reads. */
export type PeopleSlashKeyEvent = Pick<
  React.KeyboardEvent,
  'key' | 'shiftKey' | 'altKey' | 'metaKey' | 'ctrlKey' | 'preventDefault'
> & { nativeEvent: Pick<KeyboardEvent, 'isComposing'> }

type Selectable = Extract<PeopleSlashRow, { kind: 'command' | 'pair' }>
type CommandRow = Extract<PeopleSlashRow, { kind: 'command' }>

function commandRow(
  command: PeopleSlashCommandDefinition,
  context: PeopleSlashContext,
  query: string
): CommandRow {
  return {
    kind: 'command',
    key: `command:${command.id}`,
    command,
    availability: peopleSlashAvailability(command.id, context),
    alias: peopleSlashAliasMatch(command, query)
  }
}

/** Typing a name: every match, grouped with headings while nothing is typed yet. */
export function peopleSlashListRows(
  kind: PeopleSlashChatKind,
  context: PeopleSlashContext,
  query: string
): PeopleSlashRow[] {
  const commands = filterPeopleSlashCommands(kind, query)
  if (commands.length === 0) {
    return [{ kind: 'note', key: 'note:no-match', note: 'no-match', query }]
  }
  if (query) {
    return commands.map((command) => commandRow(command, context, query))
  }
  const rows: PeopleSlashRow[] = [{ kind: 'heading', key: 'heading:bots', heading: 'bots' }]
  const botCommands = commands.filter((command) => command.section === 'bots')
  if (peopleSlashHasNoBots(context)) {
    rows.push({ kind: 'note', key: 'note:add-bot', note: 'add-bot' })
  } else {
    rows.push(...botCommands.map((command) => commandRow(command, context, query)))
  }
  rows.push({
    kind: 'heading',
    key: 'heading:chat',
    heading: kind === 'group' ? 'thisGroup' : 'thisChat'
  })
  rows.push(
    ...commands
      .filter((command) => command.section === 'chat')
      .map((command) => commandRow(command, context, query))
  )
  return rows
}

/** After the name and a space: the command itself, or for `/discuss` the Bot pairs to pick from. */
export function peopleSlashArgumentRows(
  kind: PeopleSlashChatKind,
  context: PeopleSlashContext,
  pending: { id: PeopleSlashCommandId; argument: string },
  pairs: readonly PeopleSlashDiscussPair[]
): PeopleSlashRow[] {
  const command = peopleSlashCommandsFor(kind).find((entry) => entry.id === pending.id)
  if (!command) {
    return []
  }
  const row = commandRow(command, context, '')
  const rows: PeopleSlashRow[] = []
  if (command.id === 'discuss' && row.availability.ready && pairs.length > 0) {
    rows.push({ kind: 'heading', key: 'heading:pairs', heading: 'discussBetween' })
    rows.push(...pairs.map((pair) => ({ kind: 'pair' as const, key: `pair:${pair.key}`, pair })))
  } else {
    rows.push(row)
  }
  if (command.argumentRequired && !pending.argument && row.availability.ready) {
    const note = command.id === 'discuss' ? 'needs-topic' : 'needs-title'
    rows.push({ kind: 'note', key: `note:${note}`, note })
  }
  return rows
}

function isSelectable(row: PeopleSlashRow): row is Selectable {
  return row.kind === 'command' || row.kind === 'pair'
}

export function usePeopleSlashMenu({
  kind,
  context,
  pairs,
  text,
  caret,
  disabled = false,
  write,
  run
}: {
  kind: PeopleSlashChatKind
  context: PeopleSlashContext
  pairs: readonly PeopleSlashDiscussPair[]
  text: string
  caret: number
  disabled?: boolean
  /** Puts this text in the composer with the caret at `caret`. */
  write: (text: string, caret: number) => void
  run: PeopleSlashRun
}) {
  const [dismissed, setDismissed] = useState(false)
  // The highlight holds for the draft it was moved on; any new keystroke starts again at the top.
  const [highlight, setHighlight] = useState<{ text: string; key: string } | null>(null)
  // Esc keeps this draft a message; the menu comes back once the draft no longer starts with `/`.
  if (dismissed && !text.startsWith('/')) {
    setDismissed(false)
  }
  const closed = disabled || dismissed
  const query = closed ? null : matchPeopleSlashTrigger(text, caret)
  const pending = closed || query !== null ? null : matchPeopleSlashArgument(kind, text, caret)
  const rows = useMemo(
    () =>
      query !== null
        ? peopleSlashListRows(kind, context, query)
        : pending
          ? peopleSlashArgumentRows(kind, context, pending, pairs)
          : [],
    [context, kind, pairs, pending, query]
  )
  const selectable = rows.filter(isSelectable)
  const active =
    (highlight?.text === text && selectable.find((row) => row.key === highlight.key)) ||
    selectable[0] ||
    null
  const open = rows.length > 0

  const complete = useCallback(
    (command: PeopleSlashCommandDefinition) => {
      const rest = text.replace(/^\S*/, '').replace(/^[ \t]*/, '')
      const next = `/${command.id} ${rest}`
      write(next, command.id.length + 2)
    },
    [text, write]
  )

  const choose = useCallback(
    (row: Selectable) => {
      if (row.kind === 'pair') {
        if (pending?.argument) {
          run('discuss', pending.argument, row.pair)
        }
        return
      }
      // A greyed row is there to say why; choosing it runs nothing.
      if (!row.availability.ready) {
        return
      }
      if (query !== null) {
        if (row.command.argumentRequired) {
          complete(row.command)
        } else {
          run(row.command.id, '', null)
        }
        return
      }
      if (pending && (!row.command.argumentRequired || pending.argument)) {
        run(row.command.id, pending.argument, null)
      }
    },
    [complete, pending, query, run]
  )

  const move = useCallback(
    (step: 1 | -1) => {
      if (selectable.length === 0) {
        return
      }
      const at = active ? selectable.indexOf(active) : -1
      const next = selectable[(at + step + selectable.length) % selectable.length]!
      setHighlight({ text, key: next.key })
    },
    [active, selectable, text]
  )

  /** True when the key was the menu's. With no command to run, Enter stays the composer's: the
   *  draft goes out as a message, as `/usr/local/bin` should. */
  const handleKeyDown = useCallback(
    (event: PeopleSlashKeyEvent): boolean => {
      if (!open || event.nativeEvent.isComposing) {
        return false
      }
      const plain = !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey
      if (event.key === 'Escape') {
        event.preventDefault()
        setDismissed(true)
        return true
      }
      if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && plain && active) {
        event.preventDefault()
        move(event.key === 'ArrowDown' ? 1 : -1)
        return true
      }
      if (event.key === 'Tab' && plain && active) {
        event.preventDefault()
        if (active.kind === 'command' && query !== null && active.availability.ready) {
          complete(active.command)
        }
        return true
      }
      if (event.key === 'Enter' && plain && active) {
        event.preventDefault()
        choose(active)
        return true
      }
      return false
    },
    [active, choose, complete, move, open, query]
  )

  return {
    open,
    rows,
    activeKey: active?.key ?? null,
    hover: (key: string) => setHighlight({ text, key }),
    choose,
    handleKeyDown
  }
}

export type PeopleSlashMenu = ReturnType<typeof usePeopleSlashMenu>
