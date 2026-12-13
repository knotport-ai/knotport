// Custom domain display, inline attach form, DNS verification, and Agent delegation
// section rendered inside UcpResourceInspectorDialog.
import { useState } from 'react'
import { Globe, Loader2, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import {
  sanitizeCustomDomainInput,
  validateCustomDomainHostname,
  type NetworkResource,
  type UcpUpdateResourceInput,
  type VerifyCustomDomainResult
} from '../../../../shared/ucp/ucp-wire'
import { CustomDomainSetupCard } from './CustomDomainSetupCard'
import type { CustomDomainAgentHandoffPayload } from './custom-domain-agent-handoff'
import { formatKnotportNetworkError } from './ucp-error-message'

export type InspectorCustomDomainSectionProps = {
  resource: NetworkResource
  canonicalUri: string
  canManage: boolean
  updateResource: (resourceId: string, patch: UcpUpdateResourceInput) => Promise<NetworkResource>
  verifyDomain: (resourceId: string) => Promise<VerifyCustomDomainResult>
  onResourceUpdated: (updated: NetworkResource) => void
  onDelegateToAgent?: (payload: CustomDomainAgentHandoffPayload) => void | Promise<void>
  onCloseSurface: () => void
}

export function InspectorCustomDomainSection({
  resource,
  canonicalUri,
  canManage,
  updateResource,
  verifyDomain,
  onResourceUpdated,
  onDelegateToAgent,
  onCloseSurface
}: InspectorCustomDomainSectionProps): React.JSX.Element | null {
  const t = useTranslate()
  const [addingDomain, setAddingDomain] = useState(false)
  const [domainInput, setDomainInput] = useState('')
  const [savingDomain, setSavingDomain] = useState(false)
  const [domainSaveError, setDomainSaveError] = useState<string | null>(null)
  const [verifyingDomain, setVerifyingDomain] = useState(false)
  const [verifyMessage, setVerifyMessage] = useState<string | null>(null)

  const handleAttachDomain = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (savingDomain) {
      return
    }
    const validation = validateCustomDomainHostname(domainInput)
    if (!validation.ok) {
      setDomainSaveError(validation.error)
      return
    }
    setSavingDomain(true)
    setDomainSaveError(null)
    try {
      const updated = await updateResource(resource.resource_id, {
        custom_domain: validation.domain
      })
      onResourceUpdated(updated)
      setAddingDomain(false)
      setDomainInput('')
      toast.success(t('ucp.domain.savedToast', 'Custom domain attached'))
    } catch (err) {
      setDomainSaveError(formatKnotportNetworkError(err, 'update', t))
    } finally {
      setSavingDomain(false)
    }
  }

  const handleVerifyDomain = async (): Promise<void> => {
    if (verifyingDomain) {
      return
    }
    setVerifyingDomain(true)
    setVerifyMessage(null)
    try {
      const result = await verifyDomain(resource.resource_id)
      setVerifyMessage(result.message)
      onResourceUpdated({
        ...resource,
        custom_domain: result.custom_domain,
        custom_domain_status: result.custom_domain_status,
        custom_domain_verified_at: result.custom_domain_verified_at ?? null,
        custom_domain_verification_token: result.verification_token,
        dns_target: result.dns_target
      })
      if (result.verified) {
        toast.success(t('ucp.domain.verifiedToast', 'Custom domain verified'))
      }
    } catch (err) {
      setVerifyMessage(formatKnotportNetworkError(err, 'domain', t))
    } finally {
      setVerifyingDomain(false)
    }
  }

  if (resource.custom_domain) {
    if (canManage) {
      return (
        <CustomDomainSetupCard
          domain={resource.custom_domain}
          status={resource.custom_domain_status}
          dnsTarget={resource.dns_target}
          verificationToken={resource.custom_domain_verification_token}
          resourceTitle={resource.title}
          resourceId={resource.resource_id}
          canonicalUri={canonicalUri}
          assignedBotIds={resource.assigned_bot_ids}
          defaultRecordsExpanded={resource.custom_domain_status !== 'verified'}
          showIndexingNote={resource.custom_domain_status !== 'verified'}
          verifying={verifyingDomain}
          verificationMessage={verifyMessage}
          onVerify={handleVerifyDomain}
          onDelegateToAgent={onDelegateToAgent}
          onCloseSurface={onCloseSurface}
        />
      )
    }
    return (
      <div
        data-custom-domain-public-pill=""
        className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/25 px-2.5 py-1.5"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <Globe className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate font-mono text-xs text-foreground">
            {resource.custom_domain}
          </span>
        </div>
        <Badge variant="compactOutline">
          {resource.custom_domain_status === 'verified'
            ? t('ucp.domain.statusVerified', 'Verified')
            : t('ucp.domain.statusPending', 'Pending DNS')}
        </Badge>
      </div>
    )
  }

  if (!canManage) {
    return null
  }

  return (
    <div className="flex flex-col gap-2 rounded-md border border-dashed border-border px-2.5 py-2">
      {!addingDomain ? (
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">
            {t(
              'ucp.domain.attachHint',
              'Attach a custom domain so people and agents can find this resource by your own hostname.'
            )}
          </span>
          <Button
            type="button"
            size="xs"
            variant="outline"
            data-add-custom-domain-toggle=""
            onClick={() => setAddingDomain(true)}
          >
            <Plus className="size-3" aria-hidden />
            {t('ucp.domain.addAction', 'Add custom domain')}
          </Button>
        </div>
      ) : (
        <form className="flex flex-col gap-1.5" onSubmit={(e) => void handleAttachDomain(e)}>
          <div className="flex items-center gap-1.5">
            <Input
              value={domainInput}
              onChange={(e) => {
                setDomainInput(sanitizeCustomDomainInput(e.target.value))
                setDomainSaveError(null)
              }}
              placeholder={t('ucp.domain.placeholder', 'store.yourdomain.com')}
              variant="code"
              density="compact"
              className="min-w-0 flex-1"
              aria-label={t('ucp.domain.fieldLabel', 'Custom domain (optional)')}
            />
            <Button type="submit" size="xs" disabled={savingDomain || !domainInput.trim()}>
              {savingDomain ? <Loader2 className="size-3 animate-spin" aria-hidden /> : null}
              {t('ucp.domain.saveAction', 'Save')}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => {
                setAddingDomain(false)
                setDomainInput('')
                setDomainSaveError(null)
              }}
            >
              {t('ucp.common.cancel', 'Cancel')}
            </Button>
          </div>
          {domainSaveError ? (
            <p role="alert" className="text-2xs text-destructive">
              {domainSaveError}
            </p>
          ) : null}
        </form>
      )}
    </div>
  )
}
