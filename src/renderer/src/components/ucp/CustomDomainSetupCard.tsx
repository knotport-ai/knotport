// Compact custom domain DNS setup card with one-click Agent delegation,
// optional DNS verification trigger, and copyable CNAME & TXT records.
import { useState } from 'react'
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Globe,
  Loader2,
  RefreshCw
} from 'lucide-react'
import { CopilotBotIcon } from '@/components/icons/CopilotBotIcon'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import {
  buildCustomDomainDnsRecords,
  sanitizeCustomDomainInput,
  validateCustomDomainHostname,
  type CustomDomainStatus
} from '../../../../shared/ucp/ucp-wire'
import {
  createCustomDomainAgentHandoffPayload,
  delegateCustomDomainDnsToAgent,
  type CustomDomainAgentHandoffPayload
} from './custom-domain-agent-handoff'

export type CustomDomainSetupCardProps = {
  domain: string
  status?: CustomDomainStatus
  dnsTarget?: string | null
  verificationToken?: string | null
  resourceTitle?: string | null
  resourceId?: string | null
  canonicalUri?: string | null
  assignedBotIds?: readonly string[]
  defaultRecordsExpanded?: boolean
  showIndexingNote?: boolean
  verifying?: boolean
  verificationMessage?: string | null
  onVerify?: () => void | Promise<void>
  onDelegateToAgent?: (payload: CustomDomainAgentHandoffPayload) => void | Promise<void>
  onCloseSurface?: () => void
}

export function CustomDomainSetupCard({
  domain,
  status = 'pending',
  dnsTarget,
  verificationToken,
  resourceTitle,
  resourceId,
  canonicalUri,
  assignedBotIds,
  defaultRecordsExpanded = true,
  showIndexingNote = true,
  verifying = false,
  verificationMessage = null,
  onVerify,
  onDelegateToAgent,
  onCloseSurface
}: CustomDomainSetupCardProps): React.JSX.Element {
  const t = useTranslate()
  const [recordsOpen, setRecordsOpen] = useState(defaultRecordsExpanded)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [delegating, setDelegating] = useState(false)

  const records = buildCustomDomainDnsRecords(domain, { dnsTarget, verificationToken })
  const isVerified = status === 'verified'

  const copyField = (key: string, value: string): void => {
    const write = window.api?.ui?.writeClipboardText
      ? window.api.ui.writeClipboardText(value)
      : navigator.clipboard?.writeText(value)
    void Promise.resolve(write)
      .then(() => {
        setCopiedKey(key)
        setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1_500)
      })
      .catch(() => {
        toast.error(t('ucp.common.copyFailed', 'Could not copy address'))
      })
  }

  const handleDelegate = async (): Promise<void> => {
    if (delegating) {
      return
    }
    setDelegating(true)
    try {
      const payload = createCustomDomainAgentHandoffPayload({
        domain: records.domain,
        resourceTitle,
        resourceId,
        canonicalUri,
        dnsTarget: records.cnameTarget,
        verificationToken: records.hasExactToken ? records.txtValue : null
      })
      await (onDelegateToAgent
        ? onDelegateToAgent(payload)
        : delegateCustomDomainDnsToAgent(payload, { assignedBotIds, onCloseSurface }))
    } finally {
      setDelegating(false)
    }
  }

  return (
    <div
      data-custom-domain-setup-card=""
      className="flex flex-col gap-2 rounded-md border border-border bg-muted/30 px-2.5 py-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Globe className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate font-mono text-xs font-medium text-foreground">
            {records.domain}
          </span>
          <Badge variant={isVerified ? 'compactSubtle' : 'compactOutline'}>
            {isVerified ? (
              <span className="inline-flex items-center gap-1">
                <CheckCircle2 className="size-3" aria-hidden />
                {t('ucp.domain.statusVerified', 'Verified')}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1">
                <Clock className="size-3" aria-hidden />
                {t('ucp.domain.statusPending', 'Pending DNS')}
              </span>
            )}
          </Badge>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {!isVerified ? (
            <Button
              type="button"
              size="xs"
              variant="secondary"
              data-custom-domain-delegate-agent=""
              disabled={delegating}
              onClick={() => void handleDelegate()}
            >
              {delegating ? (
                <Loader2 className="size-3 animate-spin" aria-hidden />
              ) : (
                <CopilotBotIcon className="size-3" aria-hidden />
              )}
              {t('ucp.domain.delegateAgent', 'Let Agent configure DNS')}
            </Button>
          ) : null}

          {onVerify ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              data-custom-domain-verify=""
              disabled={verifying}
              onClick={() => void onVerify()}
            >
              {verifying ? (
                <Loader2 className="size-3 animate-spin" aria-hidden />
              ) : (
                <RefreshCw className="size-3" aria-hidden />
              )}
              {t('ucp.domain.verifyDns', 'Verify DNS')}
            </Button>
          ) : null}
        </div>
      </div>

      {showIndexingNote ? (
        <p className="text-2xs leading-snug text-muted-foreground">
          {t(
            'ucp.domain.indexingNote',
            'Indexed in Knotport Network right away; DNS verification activates direct custom-domain routing.'
          )}
        </p>
      ) : null}

      {verificationMessage ? (
        <p
          data-custom-domain-verify-message=""
          className="rounded border border-border/80 bg-background/70 px-2 py-1 text-2xs leading-snug text-foreground"
        >
          {verificationMessage}
        </p>
      ) : null}

      <div className="flex flex-col gap-1">
        <button
          type="button"
          data-custom-domain-records-toggle=""
          onClick={() => setRecordsOpen((prev) => !prev)}
          aria-expanded={recordsOpen}
          className="inline-flex w-fit items-center gap-1 text-2xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          {recordsOpen ? (
            <ChevronDown className="size-3" aria-hidden />
          ) : (
            <ChevronRight className="size-3" aria-hidden />
          )}
          <span>{t('ucp.domain.manualRecordsToggle', 'Manual DNS records (CNAME & TXT)')}</span>
        </button>

        {recordsOpen ? (
          <div
            data-custom-domain-dns-records=""
            className="flex flex-col gap-1.5 rounded border border-border/80 bg-background/70 p-2"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="rounded bg-muted px-1 py-0.5 font-mono text-3xs font-medium text-foreground">
                    CNAME
                  </span>
                  <span className="truncate font-mono text-2xs text-foreground">
                    {records.cnameHost}
                  </span>
                  <span className="text-2xs text-muted-foreground">→</span>
                  <span className="truncate font-mono text-2xs text-muted-foreground">
                    {records.cnameTarget}
                  </span>
                </div>
              </div>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                data-copy-dns="cname"
                onClick={() => copyField('cname', records.cnameTarget)}
                aria-label={t('ucp.domain.copyCname', 'Copy CNAME target')}
              >
                {copiedKey === 'cname' ? (
                  <Check className="size-3" aria-hidden />
                ) : (
                  <Copy className="size-3" aria-hidden />
                )}
              </Button>
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-1.5">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded bg-muted px-1 py-0.5 font-mono text-3xs font-medium text-foreground">
                    TXT
                  </span>
                  <span className="truncate font-mono text-2xs text-foreground">
                    {records.txtHost}
                  </span>
                  <span className="text-2xs text-muted-foreground">=</span>
                  <span className="truncate font-mono text-2xs text-muted-foreground">
                    {records.txtValue}
                  </span>
                </div>
              </div>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                data-copy-dns="txt"
                onClick={() => copyField('txt', records.txtValue)}
                aria-label={t('ucp.domain.copyTxt', 'Copy TXT verification record')}
              >
                {copiedKey === 'txt' ? (
                  <Check className="size-3" aria-hidden />
                ) : (
                  <Copy className="size-3" aria-hidden />
                )}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}

export function CustomDomainFieldSection({
  value,
  onChange,
  status = 'pending',
  dnsTarget,
  verificationToken,
  resourceTitle,
  resourceId,
  canonicalUri,
  assignedBotIds,
  onDelegateToAgent,
  onCloseSurface
}: {
  value: string
  onChange: (next: string) => void
  status?: CustomDomainStatus
  dnsTarget?: string | null
  verificationToken?: string | null
  resourceTitle?: string | null
  resourceId?: string | null
  canonicalUri?: string | null
  assignedBotIds?: readonly string[]
  onDelegateToAgent?: (payload: CustomDomainAgentHandoffPayload) => void | Promise<void>
  onCloseSurface?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const trimmed = value.trim()
  const validation = trimmed ? validateCustomDomainHostname(trimmed) : null

  return (
    <div className="flex flex-col gap-1.5" data-ucp-custom-domain-field="">
      <Label htmlFor="ucp-custom-domain" variant="dialog-field">
        {t('ucp.domain.fieldLabel', 'Custom domain (optional)')}
      </Label>
      <Input
        id="ucp-custom-domain"
        variant="code"
        density="compact"
        value={value}
        onChange={(e) => onChange(sanitizeCustomDomainInput(e.target.value))}
        placeholder={t('ucp.domain.placeholder', 'store.yourdomain.com')}
        aria-invalid={validation !== null && !validation.ok}
      />
      {validation && !validation.ok ? (
        <div
          role="alert"
          data-ucp-custom-domain-error=""
          className="rounded-md border border-destructive/40 bg-destructive/5 px-2.5 py-1.5 text-xs text-destructive"
        >
          {validation.error}
        </div>
      ) : null}
      {validation && validation.ok ? (
        <CustomDomainSetupCard
          domain={validation.domain}
          status={status}
          dnsTarget={dnsTarget}
          verificationToken={verificationToken}
          resourceTitle={resourceTitle}
          resourceId={resourceId}
          canonicalUri={canonicalUri}
          assignedBotIds={assignedBotIds}
          defaultRecordsExpanded
          showIndexingNote
          onDelegateToAgent={onDelegateToAgent}
          onCloseSurface={onCloseSurface}
        />
      ) : null}
    </div>
  )
}
