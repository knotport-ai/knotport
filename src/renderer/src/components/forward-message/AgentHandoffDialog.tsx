import { useState } from 'react'
import { ChevronRight, House, MessagesSquare, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { useBotPurposes } from '@/components/bots/use-bot-purposes'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { useBots } from '@/lib/bot-catalog'
import { botRefKey } from '@/lib/bot-hosts'
import { isDefaultSuperagent } from '../../../../shared/bots/default-bots'
import { BatchSheet, ModeSwitch, SheetActions } from './BatchSheet'
import { attachmentCount, transcript } from './message-batch'
import { handoffToAgent } from './agent-handoff'
import type { BatchDialogProps } from './ForwardBatchDialog'

export function AgentHandoffDialog({ batch, close, complete }: BatchDialogProps) {
  const t = useTranslate()
  const bots = useBots().filter((bot) => !bot.paused && bot.hostId === 'local')
  const roles = useBotPurposes()
  const [picked, setPicked] = useState<string | null>(null)
  const bot = picked
    ? bots.find((b) => botRefKey(b) === picked)
    : (bots.find(isDefaultSuperagent) ?? bots[0])
  const [expanded, setExpanded] = useState(false)
  const [home, setHome] = useState(false)
  const [instruction, setInstruction] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const send = async () => {
    if (!bot || busy) {
      return
    }
    setBusy(true)
    try {
      await handoffToAgent(bot, home, batch, instruction)
      if (instruction.trim()) {
        toast.success(t('batch.sentTo', 'Handed off to {{name}}', { name: bot.name }))
      }
      complete()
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
        <fieldset disabled={busy}>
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
                {t('batch.context', 'Messages: {{total}} · Attachments excluded: {{attachments}}', {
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
                onClick={() => setPicked(botRefKey(item))}
              >
                <BotAvatar bot={item} className="size-8 shrink-0 rounded-[17%]" />
                <span className="min-w-0 flex-1">
                  <strong className="block truncate">{item.name}</strong>
                  <small className="block truncate">
                    {roles.get(botRefKey(item)) || getAgentLabel(item.agent)}
                  </small>
                </span>
                <span className="batch-indicator">
                  {bot === item && <span className="size-1.5 rounded-full bg-current" />}
                </span>
              </button>
            ))}
          </div>
          <div className="mt-4 text-[13px] font-medium">
            {t('batch.destination', 'Destination')}
          </div>
          <ModeSwitch
            current={home}
            onChange={setHome}
            options={[
              <>
                <Plus />
                {t('batch.new', 'New chat')}
              </>,
              <>
                <House />
                {t('batch.home', 'Home Chat')}
              </>
            ]}
          />
          <label>
            {t('batch.instruction', 'Instruction')} <small>{t('batch.optional', 'Optional')}</small>
            <input
              className="batch-field mt-2 font-normal"
              placeholder={t('batch.placeholder', 'Summarize these decisions and draft the spec')}
              value={instruction}
              onChange={(event) => setInstruction(event.target.value)}
            />
          </label>
        </fieldset>
        <SheetActions
          close={close}
          busy={busy}
          disabled={!bot}
          error={error}
          notice={t(
            'batch.botPrivacy',
            'This shares text, names, source and times with the selected agent outside this conversation. Replies stay in the target chat. Without an instruction, only a draft opens.'
          )}
          submit={
            bot && instruction.trim()
              ? t('batch.handTo', 'Hand off to {{name}}', { name: bot.name })
              : t('batch.draft', 'Open draft')
          }
        />
      </form>
    </BatchSheet>
  )
}
