// Compact configuration fields for cloud-backed OpenAI Dots bots (NewBotDialog and Bot Settings).
import React, { useCallback, useEffect, useId, useState } from 'react'
import { Check, ChevronDown, ChevronRight, Cloud, Loader2, ShieldAlert } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import type {
  OpenAiDotsCredentialsStatus,
  OpenAiDotsVerifyResult
} from '../../../../shared/openai-dots/openai-dots-credentials'
import { OpenAiDotsApiKeySection } from './OpenAiDotsApiKeySection'
import {
  DEFAULT_OPENAI_DOTS_MODEL,
  validateOpenAiDotsDraft,
  type OpenAiDotsDraft
} from './openai-dots-draft'

export type OpenAiDotsFieldsProps = {
  /** Existing bot ID when editing in Bot Settings; absent during creation. */
  botId?: string
  draft: OpenAiDotsDraft
  onChange: (next: OpenAiDotsDraft) => void
  disabled?: boolean
  showValidation?: boolean
  /** Notifies Bot Settings when a per-bot key override is saved or cleared. */
  onCustomApiKeyChange?: (hasCustomApiKey: boolean) => void
  /** Optional observer for credential status loads/updates. */
  onStatusChange?: (status: OpenAiDotsCredentialsStatus | null) => void
}

export function OpenAiDotsFields({
  botId,
  draft,
  onChange,
  disabled = false,
  showValidation = false,
  onCustomApiKeyChange,
  onStatusChange
}: OpenAiDotsFieldsProps): React.JSX.Element {
  const t = useTranslate()
  const agentIdInputId = useId()
  const modelInputId = useId()
  const instructionsInputId = useId()
  const baseUrlInputId = useId()
  const mcpToggleId = useId()
  const targetErrorId = useId()
  const baseUrlErrorId = useId()

  const [status, setStatus] = useState<OpenAiDotsCredentialsStatus | null>(null)
  const [verifying, setVerifying] = useState(false)
  const [verifyResult, setVerifyResult] = useState<OpenAiDotsVerifyResult | null>(null)
  const [showAdvanced, setShowAdvanced] = useState(() => draft.apiBaseUrl.trim().length > 0)

  const refreshStatus = useCallback(async () => {
    const api = window.api?.openAiDotsCredentials
    if (!api) {
      return
    }
    try {
      const next = await api.getStatus(botId)
      setStatus(next)
      onStatusChange?.(next)
    } catch {
      setStatus(null)
      onStatusChange?.(null)
    }
  }, [botId, onStatusChange])

  useEffect(() => {
    void refreshStatus()
  }, [refreshStatus])

  const { targetMissing, invalidBaseUrl } = validateOpenAiDotsDraft(draft)
  const targetInvalid = showValidation && targetMissing
  const baseUrlInvalid = showValidation && invalidBaseUrl

  const handleVerify = async (): Promise<void> => {
    const api = window.api?.openAiDotsCredentials
    if (!api || verifying) {
      return
    }
    setVerifying(true)
    setVerifyResult(null)
    try {
      const result = await api.verify({
        ...(botId ? { botId } : {}),
        ...(draft.pendingApiKey.trim() ? { apiKey: draft.pendingApiKey.trim() } : {}),
        ...(draft.apiBaseUrl.trim() ? { apiBaseUrl: draft.apiBaseUrl.trim() } : {}),
        ...(draft.remoteAgentId.trim() ? { remoteAgentId: draft.remoteAgentId.trim() } : {}),
        ...(draft.model.trim() ? { model: draft.model.trim() } : {})
      })
      setVerifyResult(result)
    } catch (error) {
      setVerifyResult({
        ok: false,
        baseUrl: draft.apiBaseUrl.trim() || 'https://api.openai.com/v1',
        error:
          error instanceof Error
            ? error.message
            : t('bots.openaiDots.verifyFailed', 'Could not verify connection.')
      })
    } finally {
      setVerifying(false)
    }
  }

  const keyConfigured = Boolean(status?.configured || draft.pendingApiKey.trim().length > 0)

  return (
    <div
      data-slot="openai-dots-fields"
      className="space-y-3 rounded-lg border border-border bg-foreground/[0.025] p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Cloud className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <h4 className="truncate text-sm font-semibold text-foreground">
            {t('bots.openaiDots.sectionTitle', 'OpenAI Dot connection')}
          </h4>
        </div>
        <Badge variant="compactSubtle" className="h-4 px-1.5 py-0 text-3xs font-medium">
          {t('bots.cloudBadge', 'Cloud')}
        </Badge>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="min-w-0 space-y-1">
          <Label htmlFor={agentIdInputId} className="text-[13px] font-medium text-foreground">
            {t('bots.openaiDots.agentIdLabel', 'Agent or workflow ID')}
          </Label>
          <Input
            id={agentIdInputId}
            type="text"
            autoComplete="off"
            spellCheck={false}
            disabled={disabled}
            aria-invalid={targetInvalid || undefined}
            aria-describedby={targetInvalid ? targetErrorId : undefined}
            placeholder={t('bots.openaiDots.agentIdPlaceholder', 'Optional (e.g. pmpt_… or wf_…)')}
            value={draft.remoteAgentId}
            onChange={(event) => onChange({ ...draft, remoteAgentId: event.target.value })}
            className="h-8 text-xs font-mono"
          />
        </div>
        <div className="min-w-0 space-y-1">
          <Label htmlFor={modelInputId} className="text-[13px] font-medium text-foreground">
            {t('bots.openaiDots.modelLabel', 'Direct model fallback')}
          </Label>
          <Input
            id={modelInputId}
            type="text"
            autoComplete="off"
            spellCheck={false}
            disabled={disabled}
            aria-invalid={targetInvalid || undefined}
            aria-describedby={targetInvalid ? targetErrorId : undefined}
            placeholder={DEFAULT_OPENAI_DOTS_MODEL}
            value={draft.model}
            onChange={(event) => onChange({ ...draft, model: event.target.value })}
            className="h-8 text-xs font-mono"
          />
        </div>
      </div>
      <p className="text-xs leading-4 text-muted-foreground">
        {t(
          'bots.openaiDots.targetHelp',
          'Provide a saved OpenAI Agent or workflow ID, a direct model fallback, or both.'
        )}
      </p>
      {targetInvalid ? (
        <p id={targetErrorId} role="alert" className="text-xs text-destructive">
          {t(
            'bots.openaiDots.validation.targetRequired',
            'Enter an OpenAI Agent or workflow ID, or specify a direct model.'
          )}
        </p>
      ) : null}

      <div className="space-y-1">
        <Label htmlFor={instructionsInputId} className="text-[13px] font-medium text-foreground">
          {t('bots.openaiDots.instructionsLabel', 'System instructions')}
        </Label>
        <Textarea
          id={instructionsInputId}
          rows={2}
          disabled={disabled}
          placeholder={t(
            'bots.openaiDots.instructionsPlaceholder',
            'Optional instructions for direct model mode or extra guidance'
          )}
          value={draft.instructions}
          onChange={(event) => onChange({ ...draft, instructions: event.target.value })}
          className="min-h-14 resize-y text-xs leading-4"
        />
      </div>

      <OpenAiDotsApiKeySection
        botId={botId}
        draft={draft}
        status={status}
        disabled={disabled}
        onChange={onChange}
        onStatusUpdated={(next) => {
          setStatus(next)
          onStatusChange?.(next)
        }}
        onCustomApiKeyChange={onCustomApiKeyChange}
        onClearVerify={() => setVerifyResult(null)}
      />

      <div className="flex items-start justify-between gap-3 border-t border-border pt-2.5">
        <div className="min-w-0 space-y-0.5">
          <Label htmlFor={mcpToggleId} className="text-[13px] font-medium text-foreground">
            {t(
              'bots.openaiDots.attachMcpLabel',
              'Allow Knotport Network MCP tools (owner turns only)'
            )}
          </Label>
          <p className="text-xs leading-4 text-muted-foreground">
            {t(
              'bots.openaiDots.attachMcpHelp',
              'Attaches your Knotport Network MCP endpoint on owner turns. Non-owner group and DM turns stay confined.'
            )}
          </p>
        </div>
        <Switch
          id={mcpToggleId}
          size="compact"
          disabled={disabled}
          checked={draft.attachKnotportMcp}
          onCheckedChange={(checked) => onChange({ ...draft, attachKnotportMcp: checked })}
        />
      </div>

      <div className="border-t border-border pt-2">
        <button
          type="button"
          onClick={() => setShowAdvanced((open) => !open)}
          className="flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          {showAdvanced ? (
            <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
          )}
          {t('bots.openaiDots.advancedEndpoint', 'Custom API endpoint (optional)')}
        </button>
        {showAdvanced ? (
          <div className="mt-2 space-y-1">
            <Label htmlFor={baseUrlInputId} className="text-[13px] font-medium text-foreground">
              {t('bots.openaiDots.baseUrlLabel', 'API base URL')}
            </Label>
            <Input
              id={baseUrlInputId}
              type="url"
              autoComplete="off"
              spellCheck={false}
              disabled={disabled}
              aria-invalid={baseUrlInvalid || undefined}
              aria-describedby={baseUrlInvalid ? baseUrlErrorId : undefined}
              placeholder="https://api.openai.com/v1"
              value={draft.apiBaseUrl}
              onChange={(event) => onChange({ ...draft, apiBaseUrl: event.target.value })}
              className="h-8 text-xs font-mono"
            />
            {baseUrlInvalid ? (
              <p id={baseUrlErrorId} role="alert" className="text-xs text-destructive">
                {t('bots.openaiDots.validation.invalidBaseUrl', 'Enter a valid http or https URL.')}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled || verifying || !keyConfigured || invalidBaseUrl}
          onClick={() => void handleVerify()}
          className="h-7 gap-1.5 px-2.5 text-xs"
        >
          {verifying ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
          ) : verifyResult?.ok ? (
            <Check className="size-3.5" aria-hidden="true" />
          ) : null}
          {verifying
            ? t('bots.openaiDots.verifying', 'Verifying…')
            : t('bots.openaiDots.verifyButton', 'Verify connection')}
        </Button>
        {verifyResult ? (
          verifyResult.ok ? (
            <span role="status" className="text-xs text-muted-foreground">
              {t('bots.openaiDots.verifySucceeded', 'Connection verified')}
            </span>
          ) : (
            <span role="alert" className="flex min-w-0 items-center gap-1 text-xs text-destructive">
              <ShieldAlert className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{verifyResult.error}</span>
            </span>
          )
        ) : null}
      </div>
    </div>
  )
}
