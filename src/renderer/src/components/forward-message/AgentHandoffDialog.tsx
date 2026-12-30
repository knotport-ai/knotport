import { useState } from 'react'
import { Check, ChevronRight, MessagesSquare } from 'lucide-react'
import { toast } from 'sonner'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { useBotPurposes } from '@/components/bots/use-bot-purposes'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { useBots } from '@/lib/bot-catalog'
import { botRefKey } from '@/lib/bot-hosts'
import { isDefaultSuperagent } from '../../../../shared/bots/default-bots'
import { BatchSheet, SheetActions } from './BatchSheet'
import { attachmentCount, transcript } from './message-batch'
import { openBotItem } from '../bots/items/bot-item-open'
import { isBotSingleSession } from '../../../../shared/bots/chief-of-staff-policy'
import { HandoffDestination } from './HandoffDestination'
import { canTrack, suggestedTitle, type Destination } from './handoff-target'
import { handoffToAgent } from './agent-handoff'
import type { BatchDialogProps } from './ForwardBatchDialog'

export function AgentHandoffDialog({ batch, close, complete }: BatchDialogProps) {
  const t = useTranslate()
  const bots = useBots().filter(
    (bot) => !bot.paused && bot.hostId === 'local' && !bot.shareViewer && !bot.remoteBot
  )
  const roles = useBotPurposes()
  const [picked, setPicked] = useState<string | null>(null)
  const bot = picked
    ? bots.find((b) => botRefKey(b) === picked)
    : (bots.find(isDefaultSuperagent) ?? bots[0])
  const [expanded, setExpanded] = useState(false)
  const [destination, setDestination] = useState<Destination | 'existing'>('new')
  const [tracking, setTracking] = useState(false)
  const [title, setTitle] = useState<string>()
  const [retry, setRetry] = useState<Awaited<ReturnType<typeof handoffToAgent>>>()
  const choice = isBotSingleSession(bot) ? 'home' : destination
  const [instruction, setInstruction] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const suggestion = suggestedTitle(instruction, batch)
  const track = tracking && !!instruction.trim()
  const send = async () => {
    if (!bot || busy || choice === 'existing') {
      return
    }
    setBusy(true)
    try {
      const result =
        retry ??
        (await handoffToAgent(
          bot,
          choice,
          batch,
          instruction,
          track ? title?.trim() || suggestion : undefined
        ))
      if (result?.track) {
        let uid: string
        try {
          uid = await result.track()
        } catch {
          setRetry(result)
          setError(
            t(
              'batch.trackFailed',
              'Messages handed off. Could not create the task. Retry to create only the task.'
            )
          )
          setBusy(false)
          return
        }
        complete()
        if (await result.open()) {
          openBotItem(bot, uid)
        }
        return
      }
      if (instruction.trim()) {
        toast.success(t('batch.sentTo', 'Handed off to {{name}}', { name: bot.name }))
      }
      complete()
      await result?.open()
    } catch {
      setError(
        t(
          'batch.handoffFailed',
          'Could not complete the handoff. Check the agent chat before trying again.'
        )
      )
      setBusy(false)
    }
  }
  const count = batch.messages.length
  const authors = [...new Set(batch.messages.map((m) => m.authorName))].join(', ')
  return (
    <BatchSheet
      title={t('batch.handoff', 'Hand off to Agent')}
      description={t('batch.agentIntro', 'Choose who will work with the selected messages.')}
      close={close}
      busy={busy}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void send()
        }}
      >
        <fieldset disabled={busy || !!retry}>
          <button
            className="batch-context"
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            <MessagesSquare className="size-6 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <strong className="break-words">{batch.source}</strong>{' '}
              <small>
                {t('batch.context', 'Messages: {{total}} · Attachments: {{attachments}}', {
                  total: count,
                  attachments: attachmentCount(batch.messages)
                })}
              </small>
              <small className="block truncate">{authors}</small>
            </span>
            <ChevronRight className={expanded ? 'size-4 rotate-90' : 'size-4'} />
          </button>
          {expanded && (
            <p className="scrollbar-sleek max-h-40 overflow-y-auto text-sm whitespace-pre-wrap break-words">
              {transcript(batch.messages)}
            </p>
          )}
          <b className="text-[13px]">{t('batch.agent', 'Agent')}</b>
          <div className="scrollbar-sleek mt-2 max-h-44 overflow-y-auto px-1">
            {!bots.length && <small>{t('batch.noAgents', 'No available local agents.')}</small>}
            {bots.map((item) => (
              <button
                className="batch-result"
                key={botRefKey(item)}
                type="button"
                aria-pressed={bot === item}
                onClick={() => {
                  if (bot !== item) {
                    setPicked(botRefKey(item))
                    setDestination('new')
                    setTracking(false)
                    setTitle(undefined)
                    setError('')
                  }
                }}
              >
                <BotAvatar bot={item} className="size-8 shrink-0 rounded-[17%]" />
                <span className="min-w-0 flex-1">
                  <strong className="block truncate">{item.name}</strong>
                  <small className="block truncate">
                    {roles.get(botRefKey(item)) || getAgentLabel(item.agent)}
                  </small>
                </span>
                <span className="batch-indicator size-4.5">
                  {bot === item && <span className="size-1.5 rounded-full bg-current" />}
                </span>
              </button>
            ))}
          </div>
          {bot && (
            <HandoffDestination
              key={botRefKey(bot)}
              bot={bot}
              value={choice}
              change={setDestination}
            />
          )}
          <label>
            {t('batch.instruction', 'Instruction')} <small>{t('batch.optional', 'Optional')}</small>
            <input
              className="batch-field mt-2 font-normal"
              placeholder={t('batch.placeholder', 'Summarize these decisions and draft the spec')}
              value={instruction}
              onChange={(event) => setInstruction(event.target.value)}
            />
          </label>
          {bot && canTrack(bot) && (
            <>
              <button
                type="button"
                role="checkbox"
                aria-checked={track}
                disabled={!instruction.trim()}
                className="batch-result"
                onClick={() => setTracking(!tracking)}
              >
                <span className="batch-indicator size-4.5">
                  {track && <Check className="size-3.5" />}
                </span>
                <strong>{t('batch.track', 'Track as task')}</strong>
                {!instruction.trim() && (
                  <small>{t('batch.trackHint', 'Add an instruction to track this handoff.')}</small>
                )}
              </button>
              {track && (
                <label>
                  {t('batch.taskTitle', 'Task title')}
                  <input
                    className="batch-field mt-2 font-normal"
                    maxLength={120}
                    value={title ?? suggestion}
                    placeholder={suggestion}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </label>
              )}
            </>
          )}
        </fieldset>
        <SheetActions
          close={close}
          busy={busy}
          disabled={!bot || choice === 'existing'}
          error={error}
          notice={t(
            'batch.botPrivacy',
            'The agent receives quoted messages and available images. Other files and drafts include names only. Replies stay in the target chat. Without an instruction, only a draft opens.'
          )}
          submit={
            retry
              ? t('batch.retryItem', 'Retry task creation')
              : bot && instruction.trim()
                ? t('batch.handTo', 'Hand off to {{name}}', { name: bot.name })
                : t('batch.draft', 'Open draft')
          }
        />
      </form>
    </BatchSheet>
  )
}
