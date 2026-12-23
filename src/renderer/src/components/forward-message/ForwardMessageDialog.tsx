import { useMemo, useState } from 'react'
import { ArrowUpRight, Loader2, MessageSquare } from 'lucide-react'
import { toast } from 'sonner'
import { BotAvatar } from '@/components/bots/BotAvatar'
import {
  BotGroupMosaic,
  groupMosaicBots,
  groupMosaicPeople
} from '@/components/bots/BotGroupMosaic'
import { formatUnifiedGroupMemberCount } from '@/components/bots/UnifiedGroupRow'
import { botErrorMessage } from '@/components/bots/bot-presentation'
import { useUnifiedGroups } from '@/components/bots/use-unified-groups'
import { PersonAvatar } from '@/components/people/PersonAvatar'
import { usePeople } from '@/components/people/use-people'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList
} from '@/components/ui/command'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel } from '@/components/ui/dialog-parts'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { useBots } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { useAppStore } from '@/store'
import {
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { botGroupMemberBots } from '../../../../shared/bots/bot-sidebar-entries'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { formatPlainTextPreview } from '../../../../shared/text/markdown-preview'
import {
  collectRecentSessionTargets,
  dispatchForwardedMessage,
  filterForwardTargets,
  type ForwardMessagePayload,
  type ForwardTarget
} from './forward-message-format'
import { ForwardedSourceAvatar } from './ForwardedMessageCard'

type ForwardMessageDialogProps = {
  open: boolean
  payload: ForwardMessagePayload | null
  onOpenChange: (open: boolean) => void
  /** Optional override for tests and fixtures. */
  targetsOverride?: readonly ForwardTarget[]
  /** Optional override for tests and fixtures. */
  onDispatch?: (
    target: ForwardTarget,
    payload: ForwardMessagePayload,
    note: string
  ) => Promise<void>
}

export function ForwardMessageDialog({
  open,
  payload,
  onOpenChange,
  targetsOverride,
  onDispatch
}: ForwardMessageDialogProps): React.JSX.Element | null {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  const [note, setNote] = useState('')
  const [sendingId, setSendingId] = useState<string | null>(null)

  const bots = useBots(open && !targetsOverride)
  const botGroups = useBotGroups(open && !targetsOverride)
  const { groups: unifiedGroups } = useUnifiedGroups()
  const { snapshot: peopleSnapshot } = usePeople()
  const worktreesByRepo = useAppStore(selectWorktreesByRepo)
  const folderWorkspaces = useAppStore(selectFolderWorkspaces)

  const worktreeNames = useMemo(() => {
    const names = new Map<string, string>()
    for (const list of Object.values(worktreesByRepo)) {
      for (const worktree of list) {
        names.set(worktree.id, worktree.displayName || worktree.branch || worktree.id)
      }
    }
    for (const folder of folderWorkspaces) {
      names.set(folderWorkspaceKey(folder.id), folder.name)
    }
    return names
  }, [worktreesByRepo, folderWorkspaces])

  const liveTargets = useMemo<ForwardTarget[]>(() => {
    if (targetsOverride) {
      return [...targetsOverride]
    }
    const list: ForwardTarget[] = []
    for (const bot of bots) {
      const subtitle = getAgentLabel(bot.agent)
      list.push({
        kind: 'bot',
        id: `bot:${bot.hostId}:${bot.id}`,
        label: bot.name,
        subtitle,
        bot,
        searchText: `${bot.name} ${subtitle}`
      })
    }
    const migratedFolders = new Set(
      unifiedGroups.flatMap((g) => (g.folderWorkspaceId ? [g.folderWorkspaceId] : []))
    )
    for (const ug of unifiedGroups) {
      if (ug.closedAt !== null) {
        continue
      }
      const activePeople = ug.members.filter((m) => m.membershipState === 'active').length
      const activeBots = ug.botMembers.filter((b) => b.membershipState === 'active').length
      const subtitle = formatUnifiedGroupMemberCount(t, activePeople, activeBots)
      list.push({
        kind: 'unified-group',
        id: `unified-group:${ug.id}`,
        label: ug.title,
        subtitle,
        group: ug,
        searchText: ug.title
      })
    }
    for (const group of botGroups) {
      if (migratedFolders.has(group.folderWorkspaceId)) {
        continue
      }
      const members = botGroupMemberBots(group, bots)
      const subtitle = t('bots.groups.botsCount', '{{count}} bots', {
        count: members.length,
        defaultValue_one: '{{count}} bot'
      })
      list.push({
        kind: 'bot-group',
        id: `bot-group:${group.hostId}:${group.id}`,
        label: group.name,
        subtitle,
        group,
        memberBots: members,
        searchText: `${group.name} ${members.map((m) => m.name).join(' ')}`
      })
    }
    if (peopleSnapshot.kind === 'ready') {
      for (const person of peopleSnapshot.contacts) {
        const subtitle = person.handle || t('people.section.title', 'People')
        list.push({
          kind: 'person',
          id: `person:${person.id}`,
          label: person.name,
          subtitle,
          person,
          searchText: `${person.name} ${person.handle}`
        })
      }
    }
    const tabsByWorktree = open ? useAppStore.getState().unifiedTabsByWorktree : {}
    const botSessionIds = new Set(bots.flatMap((b) => (b.chatSessionId ? [b.chatSessionId] : [])))
    for (const sessionTarget of collectRecentSessionTargets({
      tabsByWorktree,
      worktreeNames,
      excludeSessionId: payload?.sourceSessionId ?? null
    })) {
      if (!botSessionIds.has(sessionTarget.sessionId)) {
        list.push(sessionTarget)
      }
    }
    return list
  }, [
    open,
    targetsOverride,
    bots,
    unifiedGroups,
    botGroups,
    peopleSnapshot,
    worktreeNames,
    payload?.sourceSessionId,
    t
  ])

  const filtered = useMemo(() => filterForwardTargets(liveTargets, query), [liveTargets, query])
  const botTargets = useMemo(() => filtered.filter((tItem) => tItem.kind === 'bot'), [filtered])
  const groupTargets = useMemo(
    () => filtered.filter((tItem) => tItem.kind === 'bot-group' || tItem.kind === 'unified-group'),
    [filtered]
  )
  const personTargets = useMemo(
    () => filtered.filter((tItem) => tItem.kind === 'person'),
    [filtered]
  )
  const sessionTargets = useMemo(
    () => filtered.filter((tItem) => tItem.kind === 'session'),
    [filtered]
  )

  if (!open || !payload) {
    return null
  }

  const senderLabel = payload.senderName?.trim()
    ? t('components.forwardMessage.fromSender', 'From {{sender}}', {
        sender: payload.senderName.trim()
      })
    : payload.sourceLabel?.trim()
      ? t('components.forwardMessage.fromSender', 'From {{sender}}', {
          sender: payload.sourceLabel.trim()
        })
      : t('components.forwardMessage.messageLabel', 'Message')

  const handleSelect = async (target: ForwardTarget): Promise<void> => {
    if (sendingId) {
      return
    }
    setSendingId(target.id)
    try {
      await (onDispatch
        ? onDispatch(target, payload, note)
        : dispatchForwardedMessage(target, payload, note))
      toast.success(
        t('components.forwardMessage.sent', 'Forwarded to {{target}}', {
          target: target.label
        })
      )
      setQuery('')
      setNote('')
      onOpenChange(false)
    } catch (error) {
      toast.error(botErrorMessage(error))
    } finally {
      setSendingId(null)
    }
  }

  const renderTargetIcon = (target: ForwardTarget): React.JSX.Element => {
    switch (target.kind) {
      case 'bot':
        return <BotAvatar bot={target.bot} className="size-6 shrink-0 rounded-[17%] text-2xs" />
      case 'bot-group':
        return (
          <BotGroupMosaic
            members={target.memberBots ?? botGroupMemberBots(target.group, bots)}
            className="size-6 shrink-0"
          />
        )
      case 'unified-group': {
        const botTiles = groupMosaicBots(target.group.botMembers, bots)
        const peopleTiles = groupMosaicPeople(target.group.members)
        return (
          <BotGroupMosaic
            members={botTiles}
            people={peopleTiles}
            imageUrl={target.group.groupAvatarAsset}
            className="size-6 shrink-0"
          />
        )
      }
      case 'person':
        return (
          <PersonAvatar
            face={target.person.face}
            name={target.person.name}
            className="size-6 shrink-0 text-2xs"
          />
        )
      case 'session':
        return (
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
            <MessageSquare className="size-3.5" />
          </span>
        )
    }
  }

  const renderGroup = (heading: string, items: readonly ForwardTarget[]) => {
    if (items.length === 0) {
      return null
    }
    return (
      <CommandGroup key={heading} heading={heading} variant="menu">
        {items.map((target) => {
          const isSending = sendingId === target.id
          return (
            <CommandItem
              key={target.id}
              value={target.id}
              disabled={Boolean(sendingId)}
              onSelect={() => void handleSelect(target)}
              className="cursor-pointer"
            >
              {renderTargetIcon(target)}
              <span className="flex min-w-0 flex-1 items-baseline gap-2">
                <span className="truncate text-[13px] font-medium text-foreground">
                  {target.label}
                </span>
                <span className="truncate text-xs text-muted-foreground">{target.subtitle}</span>
              </span>
              {isSending ? (
                <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
              ) : (
                <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground/70" />
              )}
            </CommandItem>
          )
        })}
      </CommandGroup>
    )
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && sendingId) {
          return
        }
        if (!next) {
          setQuery('')
          setNote('')
        }
        onOpenChange(next)
      }}
    >
      <DialogContent size="form" scrollable busy={Boolean(sendingId)}>
        <DialogHeader>
          <DialogTitle size="compact">
            {t('components.forwardMessage.title', 'Forward message')}
          </DialogTitle>
          <DialogDescription size="compact">
            {t(
              'components.forwardMessage.description',
              'Send this message to a bot, group, person, or recent session.'
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-xl bg-muted/50 px-3 py-2 dark:bg-muted/40">
          <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-chat-mention-ink">
            <ForwardedSourceAvatar
              forwarded={{
                senderName: payload.senderName ?? null,
                sourceLabel: payload.sourceLabel ?? null,
                senderKind: payload.senderKind ?? null,
                avatar: payload.senderAvatar ?? null
              }}
              className="size-3.5 shrink-0 rounded-[17%] text-3xs"
            />
            <span className="truncate">{senderLabel}</span>
          </div>
          <p className="mt-1 line-clamp-2 text-[13px] leading-snug text-foreground">
            {formatPlainTextPreview(payload.text) || payload.text}
          </p>
        </div>

        <Input
          density="row"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          disabled={Boolean(sendingId)}
          placeholder={t('components.forwardMessage.notePlaceholder', 'Add a note (optional)…')}
          aria-label={t('components.forwardMessage.noteLabel', 'Optional note')}
        />

        <Command shouldFilter={false} surface="inline" density="model">
          <CommandInput
            variant="pill"
            value={query}
            onValueChange={setQuery}
            disabled={Boolean(sendingId)}
            placeholder={t(
              'components.forwardMessage.searchPlaceholder',
              'Search bots, groups, people, or sessions…'
            )}
            aria-label={t('components.forwardMessage.searchLabel', 'Search forward targets')}
            autoFocus
          />
          <div className="mt-2 rounded-lg border border-border/70 bg-background/50 p-0.5">
            <CommandList className="max-h-72">
              {filtered.length === 0 ? (
                <CommandEmpty>
                  {t('components.forwardMessage.empty', 'No matching recipients.')}
                </CommandEmpty>
              ) : (
                <>
                  {renderGroup(t('bots.title', 'Bots'), botTargets)}
                  {renderGroup(t('sidebar.groups.title', 'Groups'), groupTargets)}
                  {renderGroup(t('people.section.title', 'People'), personTargets)}
                  {renderGroup(
                    t('components.forwardMessage.recentSessions', 'Recent sessions'),
                    sessionTargets
                  )}
                </>
              )}
            </CommandList>
          </div>
        </Command>

        <DialogFooter>
          <DialogCancel disabled={Boolean(sendingId)}>
            {t('components.native-chat.question.cancel', 'Cancel')}
          </DialogCancel>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
