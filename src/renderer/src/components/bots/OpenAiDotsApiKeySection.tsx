// Masked API key status and entry section for OpenAiDotsFields.
import React, { useId, useState } from 'react'
import { KeyRound, Loader2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { OpenAiDotsCredentialsStatus } from '../../../../shared/openai-dots/openai-dots-credentials'
import type { OpenAiDotsDraft, OpenAiDotsKeyScope } from './openai-dots-draft'

function keyStatusLabel(
  status: OpenAiDotsCredentialsStatus | null,
  t: ReturnType<typeof useTranslate>
): string {
  if (!status) {
    return t('bots.openaiDots.keyStatus.checking', 'Checking key…')
  }
  if (status.unreadable) {
    return t('bots.openaiDots.keyStatus.unreadable', 'Key unreadable on this device')
  }
  if (status.hasBotKey) {
    return t('bots.openaiDots.keyStatus.botOverride', 'Per-bot key saved')
  }
  if (status.hasSharedKey) {
    return t('bots.openaiDots.keyStatus.shared', 'Profile key saved')
  }
  if (status.envKeyConfigured) {
    return t('bots.openaiDots.keyStatus.env', 'Environment key detected')
  }
  return t('bots.openaiDots.keyStatus.missing', 'Not configured')
}

export function OpenAiDotsApiKeySection({
  botId,
  draft,
  status,
  disabled,
  onChange,
  onStatusUpdated,
  onCustomApiKeyChange,
  onClearVerify
}: {
  botId?: string
  draft: OpenAiDotsDraft
  status: OpenAiDotsCredentialsStatus | null
  disabled: boolean
  onChange: (next: OpenAiDotsDraft) => void
  onStatusUpdated: (next: OpenAiDotsCredentialsStatus) => void
  onCustomApiKeyChange?: (hasCustomApiKey: boolean) => void
  onClearVerify: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const apiKeyInputId = useId()
  const [savingKey, setSavingKey] = useState(false)
  const [clearingKey, setClearingKey] = useState(false)
  const [keyError, setKeyError] = useState<string | null>(null)
  const [keyNotice, setKeyNotice] = useState<string | null>(null)

  const activeScope: OpenAiDotsKeyScope = draft.keyScope
  const canSaveImmediate = activeScope === 'shared' || Boolean(botId)
  const hasRemovableKey =
    activeScope === 'bot' ? Boolean(botId && status?.hasBotKey) : Boolean(status?.hasSharedKey)

  const handleSaveKey = async (): Promise<void> => {
    const trimmed = draft.pendingApiKey.trim()
    const api = window.api?.openAiDotsCredentials
    if (!trimmed || !api || !canSaveImmediate) {
      return
    }
    setSavingKey(true)
    setKeyError(null)
    setKeyNotice(null)
    onClearVerify()
    try {
      const updated = await api.saveApiKey(trimmed, activeScope === 'bot' ? botId : undefined)
      onStatusUpdated(updated)
      onChange({ ...draft, pendingApiKey: '' })
      if (activeScope === 'bot') {
        onCustomApiKeyChange?.(true)
      }
      setKeyNotice(
        activeScope === 'bot'
          ? t('bots.openaiDots.keySavedBot', 'Per-bot key saved in encrypted storage.')
          : t('bots.openaiDots.keySavedShared', 'Profile key saved in encrypted storage.')
      )
    } catch (error) {
      setKeyError(
        error instanceof Error
          ? error.message
          : t('bots.openaiDots.keySaveFailed', 'Could not save API key.')
      )
    } finally {
      setSavingKey(false)
    }
  }

  const handleClearKey = async (): Promise<void> => {
    const api = window.api?.openAiDotsCredentials
    if (!api || !hasRemovableKey) {
      return
    }
    setClearingKey(true)
    setKeyError(null)
    setKeyNotice(null)
    onClearVerify()
    try {
      const updated = await api.clearApiKey(activeScope === 'bot' ? botId : undefined)
      onStatusUpdated(updated)
      if (activeScope === 'bot') {
        onCustomApiKeyChange?.(false)
      }
      setKeyNotice(
        activeScope === 'bot'
          ? t('bots.openaiDots.keyClearedBot', 'Per-bot key removed.')
          : t('bots.openaiDots.keyClearedShared', 'Profile key removed.')
      )
    } catch (error) {
      setKeyError(
        error instanceof Error
          ? error.message
          : t('bots.openaiDots.keyClearFailed', 'Could not remove API key.')
      )
    } finally {
      setClearingKey(false)
    }
  }

  return (
    <div className="space-y-2 border-t border-border pt-2.5">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <Label
          htmlFor={apiKeyInputId}
          className="flex items-center gap-1.5 text-[13px] font-medium text-foreground"
        >
          <KeyRound className="size-3.5 text-muted-foreground" aria-hidden="true" />
          {t('bots.openaiDots.apiKeyLabel', 'OpenAI API key')}
        </Label>
        <Badge
          variant={status?.configured ? 'dot' : 'compactMuted'}
          className="text-2xs font-medium"
        >
          <span
            className={cn(
              'size-1.5 rounded-full',
              status?.unreadable
                ? 'bg-destructive'
                : status?.configured
                  ? 'bg-workspace-status-review'
                  : 'bg-muted-foreground/50'
            )}
            aria-hidden="true"
          />
          {keyStatusLabel(status, t)}
          {status?.maskedHint ? (
            <span className="font-mono text-muted-foreground"> · {status.maskedHint}</span>
          ) : null}
        </Badge>
      </div>

      <div className="flex items-center gap-1.5">
        <Button
          type="button"
          size="xs"
          variant={activeScope === 'shared' ? 'secondary' : 'ghost'}
          disabled={disabled}
          onClick={() => {
            setKeyError(null)
            setKeyNotice(null)
            onChange({ ...draft, keyScope: 'shared' })
          }}
          className="h-6 px-2 text-xs"
        >
          {t('bots.openaiDots.keyScope.shared', 'Shared profile key')}
        </Button>
        <Button
          type="button"
          size="xs"
          variant={activeScope === 'bot' ? 'secondary' : 'ghost'}
          disabled={disabled}
          onClick={() => {
            setKeyError(null)
            setKeyNotice(null)
            onChange({ ...draft, keyScope: 'bot' })
          }}
          className="h-6 px-2 text-xs"
        >
          {t('bots.openaiDots.keyScope.bot', 'Per-bot override')}
        </Button>
      </div>

      <div className="flex items-center gap-1.5">
        <Input
          id={apiKeyInputId}
          type="password"
          autoComplete="off"
          spellCheck={false}
          disabled={disabled || savingKey}
          placeholder={
            activeScope === 'bot'
              ? t('bots.openaiDots.apiKeyPlaceholderBot', 'sk-… (optional override for this bot)')
              : status?.hasSharedKey
                ? t('bots.openaiDots.apiKeyPlaceholderReplace', 'Enter a new key to update')
                : t('bots.openaiDots.apiKeyPlaceholderShared', 'sk-… (stored encrypted locally)')
          }
          value={draft.pendingApiKey}
          onChange={(event) => {
            setKeyError(null)
            setKeyNotice(null)
            onChange({ ...draft, pendingApiKey: event.target.value })
          }}
          className="h-8 flex-1 text-xs font-mono"
        />
        {canSaveImmediate ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={disabled || savingKey || !draft.pendingApiKey.trim()}
            onClick={() => void handleSaveKey()}
            className="h-8 shrink-0 px-2.5 text-xs"
          >
            {savingKey ? <Loader2 className="size-3.5 animate-spin" /> : null}
            {t('bots.openaiDots.saveKey', 'Save key')}
          </Button>
        ) : null}
        {hasRemovableKey ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={disabled || clearingKey}
            onClick={() => void handleClearKey()}
            className="h-8 shrink-0 px-2 text-xs text-muted-foreground"
          >
            {t('bots.openaiDots.clearKey', 'Remove')}
          </Button>
        ) : null}
      </div>

      <p className="text-xs leading-4 text-muted-foreground">
        {activeScope === 'bot' && !botId
          ? t(
              'bots.openaiDots.keyHelpBotPending',
              'Saved encrypted for this bot when created. Never written to bot.json.'
            )
          : t(
              'bots.openaiDots.keyHelp',
              'Stored in encrypted local storage on this device and never exposed in bot.json.'
            )}
      </p>

      {keyNotice ? (
        <p role="status" className="text-xs text-muted-foreground">
          {keyNotice}
        </p>
      ) : null}
      {keyError ? (
        <p role="alert" className="text-xs text-destructive">
          {keyError}
        </p>
      ) : null}
    </div>
  )
}
