import { resolveBatchImages } from './native-batch-images'
import { useMemo, useState, useSyncExternalStore } from 'react'
import { Check, Layers, List, Search } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { getChatClientStore } from '@/components/people/chat-client-store'
import { usePeople } from '@/components/people/use-people'
import { PersonAvatar } from '@/components/people/PersonAvatar'
import {
  BotGroupMosaic,
  groupMosaicBots,
  groupMosaicPeople
} from '@/components/bots/BotGroupMosaic'
import { formatUnifiedGroupMemberCount } from '@/components/bots/UnifiedGroupRow'
import { useBots } from '@/lib/bot-catalog'
import { BatchSheet, ModeSwitch, SheetActions } from './BatchSheet'
import { filterForwardTargets } from './forward-message-format'
import { attachmentCount, forwardUnits, MAX_TARGETS, type MessageBatch } from './message-batch'
import { createForwardDelivery, recentRecipients, type Recipient } from './batch-delivery'

function useRecipients() {
  const t = useTranslate()
  const store = getChatClientStore()
  const chat = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const { snapshot } = usePeople()
  const recipients = useMemo(() => {
    const targets: Recipient[] = []
    if (chat.status !== 'ready') {
      return targets
    }
    for (const group of chat.groups ?? []) {
      const people = group.members.filter((m) => m.membershipState === 'active')
      if (group.closedAt !== null || !people.some((m) => m.accountId === chat.accountId)) {
        continue
      }
      const bots = group.botMembers.filter((m) => m.membershipState === 'active')
      targets.push({
        kind: 'unified-group',
        id: group.id,
        group,
        label: group.title,
        subtitle: formatUnifiedGroupMemberCount(t, people.length, bots.length)
      })
    }
    if (snapshot.kind === 'ready' && snapshot.accountId === chat.accountId) {
      for (const person of snapshot.contacts) {
        if (chat.conversationsByPeer[person.id]?.peerActive === false) {
          continue
        }
        targets.push({
          kind: 'person',
          id: person.id,
          label: person.name,
          person,
          subtitle: t('batch.direct', 'Direct chat'),
          searchText: person.handle ?? undefined
        })
      }
    }
    return recentRecipients(targets, chat)
  }, [snapshot, chat, t])
  return { chat, recipients }
}

export type BatchDialogProps = { batch: MessageBatch; close: () => void; complete: () => void }
export function ForwardBatchDialog({ batch, close, complete }: BatchDialogProps) {
  const t = useTranslate()
  const { chat, recipients } = useRecipients()
  const bots = useBots()
  const [query, setQuery] = useState('')
  const [note, setNote] = useState('')
  const [individual, setIndividual] = useState(false)
  const [selected, setSelected] = useState<Recipient[]>([])
  const [oversized, setOversized] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string[]>([])
  const [retry, setRetry] = useState<ReturnType<typeof createForwardDelivery> | null>(null)
  const units = useMemo(() => forwardUnits(batch, individual, note), [batch, individual, note])
  const count = batch.messages.length
  const disabled =
    !units ||
    !selected.length ||
    chat.status !== 'ready' ||
    (!retry && selected.some((old) => !recipients.some((item) => item.id === old.id)))
  const submit = async () => {
    if (disabled || busy || !units || chat.status !== 'ready') {
      return
    }
    setBusy(true)
    const ready = retry ? units : forwardUnits(await resolveBatchImages(batch), individual, note)
    if (!ready) {
      setOversized(true)
      setBusy(false)
      return
    }
    const send = retry ?? createForwardDelivery(selected, ready, chat)
    setRetry(() => send)
    const remaining = await send()
    setBusy(false)
    if (!remaining.length) {
      complete()
    } else {
      setFailed(remaining)
    }
  }
  const filtered = filterForwardTargets(recipients, query)
  const limit = selected.length >= MAX_TARGETS
  const attachments = attachmentCount(batch.messages)
  return (
    <BatchSheet
      title={t('batch.forwardTitle', 'Forward messages')}
      description={t('batch.source', '{{count}} messages from {{source}}', {
        count,
        source: batch.source,
        defaultValue_one: '{{count}} message from {{source}}'
      })}
      close={close}
      busy={busy}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <fieldset disabled={busy || !!retry}>
          {count > 1 && (
            <>
              <ModeSwitch
                options={[
                  <>
                    <Layers />
                    {t('batch.merged', 'Merged record')}
                  </>,
                  <>
                    <List />
                    {t('batch.individual', 'Send individually')}
                  </>
                ]}
                current={individual}
                onChange={(value) => {
                  setIndividual(value)
                  setOversized(false)
                }}
              />
              <small>
                {individual
                  ? t(
                      'batch.inOrder',
                      'Each chat receives {{count}} messages in order. The first includes your note.',
                      { count }
                    )
                  : t(
                      'batch.asRecord',
                      'Each chat receives one expandable record with names and times.'
                    )}
              </small>
            </>
          )}
          <div className="batch-field mt-4 text-muted-foreground">
            <Search className="size-4" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('batch.search', 'Search people, groups, and recent chats')}
              aria-label={t('batch.search', 'Search people, groups, and recent chats')}
            />
          </div>
          <div className="mt-4 mb-1 flex items-center justify-between text-[13px]">
            <b>{t('batch.recent', 'Recent chats')}</b>
            <small>
              {t('batch.targetCount', '{{count}} of 5 selected', { count: selected.length })}
            </small>
          </div>
          <div className="scrollbar-sleek max-h-48 overflow-y-auto px-1">
            {!filtered.length && <small>{t('batch.empty', 'No matching chats')}</small>}
            {filtered.map((target) => {
              const checked = selected.some((item) => item.id === target.id)
              return (
                <button
                  type="button"
                  key={target.id}
                  className="batch-result"
                  aria-pressed={checked}
                  disabled={!checked && limit}
                  onClick={() =>
                    setSelected((current) => {
                      if (current.some((item) => item.id === target.id)) {
                        return current.filter((item) => item.id !== target.id)
                      }
                      return current.length < MAX_TARGETS ? [...current, target] : current
                    })
                  }
                >
                  {target.kind === 'person' ? (
                    <PersonAvatar
                      face={target.person.face}
                      name={target.label}
                      className="size-7"
                    />
                  ) : (
                    <BotGroupMosaic
                      people={groupMosaicPeople(target.group.members)}
                      members={groupMosaicBots(target.group.botMembers, bots)}
                      imageUrl={target.group.groupAvatarAsset}
                      className="size-7"
                    />
                  )}
                  <strong className="min-w-0 flex-1 truncate">{target.label}</strong>
                  <small>{target.subtitle}</small>
                  <span className="batch-indicator size-4.5">
                    {checked && <Check className="size-3 stroke-[2.7]" />}
                  </span>
                </button>
              )
            })}
          </div>
          <label>
            {t('batch.note', 'Note')} <small>{t('batch.optional', 'Optional')}</small>
            <input
              className="batch-field mt-2 font-normal"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
        </fieldset>
        <SheetActions
          busy={busy}
          disabled={disabled}
          close={close}
          error={
            !units || oversized
              ? t(
                  'batch.tooLarge',
                  'This forward is too large. Select fewer messages or send individually.'
                )
              : failed.length
                ? t('batch.failed', 'Not sent to {{names}}. Retry only unfinished messages.', {
                    names: failed.join(', ')
                  })
                : undefined
          }
          submit={
            retry
              ? t('batch.retry', 'Retry unfinished')
              : t('batch.send', 'Forward to {{count}} chats', {
                  count: selected.length,
                  defaultValue_one: 'Forward to {{count}} chat'
                })
          }
          notice={t(
            'batch.privacy',
            'Recipients can read the text, names, source and times. Attachments: {{total}}. Available images and voice clips are shared. Other files include names only.',
            { total: attachments }
          )}
        />
      </form>
    </BatchSheet>
  )
}
