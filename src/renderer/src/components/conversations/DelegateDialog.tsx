// Compact dialog for creating a delegation in unified Groups or 1:1 People DMs
// (composer "Delegate" action or message hover "Delegate this").
import { WeightStableLabel } from '@/components/ui/weight-stable-label'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { AccountId } from '../../../../shared/conversations/people'
import type { BotId, ServerMessageId } from '../../../../shared/conversations/chat-view'
import type {
  DelegationPurpose,
  DelegationTargetInput
} from '../../../../shared/conversations/delegation-wire'

export type DelegateTargetOption =
  | {
      kind: 'person'
      accountId: AccountId
      name: string
      disabled?: boolean
      disabledReason?: string
    }
  | {
      kind: 'bot'
      botId: BotId
      ownerAccountId: AccountId
      /** Empty for your own Bot, which reads as just its name. */
      ownerName: string
      name: string
      canPassToOwner: boolean
      passDisabledReason?: string
      disabled?: boolean
      disabledReason?: string
    }

export function DelegateDialog({
  open,
  onOpenChange,
  targets,
  initialSubject = '',
  initialDetails = '',
  replyToMessageId = null,
  onSubmit
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  targets: readonly DelegateTargetOption[]
  initialSubject?: string
  initialDetails?: string
  replyToMessageId?: ServerMessageId | null
  onSubmit: (args: {
    to: DelegationTargetInput
    purpose: DelegationPurpose
    subject: string
    details: string
    passToOwner: boolean
    replyToMessageId: ServerMessageId | null
  }) => Promise<boolean>
}): React.JSX.Element {
  const t = useTranslate()
  const firstEnabledKey = useMemo(() => {
    const first = targets.find((item) => !item.disabled)
    return first ? targetKey(first) : ''
  }, [targets])

  const [selectedKey, setSelectedKey] = useState<string>(firstEnabledKey)
  const [purpose, setPurpose] = useState<DelegationPurpose>('handoff')
  const [subject, setSubject] = useState(initialSubject)
  const [details, setDetails] = useState(initialDetails)
  const [passToOwner, setPassToOwner] = useState(true)
  const [submitting, setSubmitting] = useState(false)

  const selected = useMemo(
    () =>
      targets.find((item) => targetKey(item) === selectedKey) ?? targets.find((i) => !i.disabled),
    [selectedKey, targets]
  )

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!selected || selected.disabled || !subject.trim()) {
      return
    }
    setSubmitting(true)
    try {
      const to: DelegationTargetInput =
        selected.kind === 'bot'
          ? { kind: 'bot', bot_id: selected.botId }
          : { kind: 'person', account_id: selected.accountId }
      const ok = await onSubmit({
        to,
        purpose,
        subject: subject.trim(),
        details: details.trim(),
        passToOwner: selected.kind === 'bot' ? selected.canPassToOwner && passToOwner : false,
        replyToMessageId
      })
      if (ok) {
        setSubject('')
        setDetails('')
        onOpenChange(false)
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent steadyTop className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('conversations.delegation.dialog.title', 'Delegate')}</DialogTitle>
        </DialogHeader>
        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3.5">
          <div className="flex flex-col gap-1.5">
            <Label>{t('conversations.delegation.dialog.targetLabel', 'To')}</Label>
            <div className="scrollbar-sleek flex max-h-40 flex-col gap-1 overflow-y-auto rounded-md border border-border p-1.5">
              {targets.map((option) => {
                const key = targetKey(option)
                const active = selected && targetKey(selected) === key
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={option.disabled}
                    onClick={() => setSelectedKey(key)}
                    className={cn(
                      'flex items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs transition-colors',
                      active
                        ? 'bg-accent text-accent-foreground font-medium'
                        : 'hover:bg-muted/60 text-foreground',
                      option.disabled && 'cursor-not-allowed opacity-50 hover:bg-transparent'
                    )}
                  >
                    <span className="flex min-w-0">
                      <WeightStableLabel weight={500} truncate className="min-w-0">
                        {option.name}
                      </WeightStableLabel>
                      {option.kind === 'bot' && option.ownerName ? (
                        <span className="ml-1 min-w-0 truncate font-normal text-muted-foreground">
                          {t('conversations.delegation.ownerPossessive', "{{owner}}'s", {
                            owner: option.ownerName
                          })}
                        </span>
                      ) : null}
                    </span>
                    {option.disabled && option.disabledReason ? (
                      <span className="shrink-0 text-2xs text-muted-foreground">
                        {option.disabledReason}
                      </span>
                    ) : null}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="xs"
              variant={purpose === 'handoff' ? 'default' : 'outline'}
              onClick={() => setPurpose('handoff')}
            >
              {t('conversations.delegation.kind.handoff', 'Handed off')}
            </Button>
            <Button
              type="button"
              size="xs"
              variant={purpose === 'question' ? 'default' : 'outline'}
              onClick={() => setPurpose('question')}
            >
              {t('conversations.delegation.kind.question', 'Question')}
            </Button>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="delegate-subject">
              {t('conversations.delegation.dialog.subjectLabel', 'Subject')}
            </Label>
            <Input
              id="delegate-subject"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              maxLength={240}
              placeholder={t(
                'conversations.delegation.dialog.subjectPlaceholder',
                'Short summary of what needs doing'
              )}
              required
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="delegate-details">
              {t('conversations.delegation.dialog.detailsLabel', 'Details')}
            </Label>
            <Textarea
              id="delegate-details"
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              rows={3}
              placeholder={t(
                'conversations.delegation.dialog.detailsPlaceholder',
                'Optional context, links, or acceptance criteria'
              )}
            />
          </div>

          {selected?.kind === 'bot' ? (
            <label
              className={cn(
                'flex items-start gap-2 text-xs',
                !selected.canPassToOwner && 'opacity-60'
              )}
            >
              <Checkbox
                checked={selected.canPassToOwner && passToOwner}
                disabled={!selected.canPassToOwner}
                onCheckedChange={(checked) => setPassToOwner(checked === true)}
                className="mt-0.5"
              />
              <span className="flex flex-col gap-0.5">
                <span>
                  {t(
                    'conversations.delegation.dialog.passToOwner',
                    "Pass to {{owner}} if the bot can't finish",
                    { owner: selected.ownerName }
                  )}
                </span>
                {!selected.canPassToOwner && selected.passDisabledReason ? (
                  <span className="text-muted-foreground">{selected.passDisabledReason}</span>
                ) : null}
              </span>
            </label>
          ) : null}

          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              {t('common.cancel', 'Cancel')}
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={submitting || !selected || selected.disabled || !subject.trim()}
            >
              {t('conversations.delegation.dialog.submit', 'Delegate')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function targetKey(option: DelegateTargetOption): string {
  return option.kind === 'bot' ? `bot:${option.botId}` : `person:${option.accountId}`
}
