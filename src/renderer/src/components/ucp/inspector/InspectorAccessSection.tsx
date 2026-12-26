// The Inspector's Access & terms: who can find the resource, how orders are settled, its custom
// domain, and for the owner the unlisted share links.
import { useTranslate } from '@/i18n/use-translate'
import { resolvePublishTaxonomy } from '../../../../../shared/ucp/publish-taxonomy'
import type {
  NetworkResource,
  ResolvedResource,
  UcpUpdateResourceInput,
  VerifyCustomDomainResult
} from '../../../../../shared/ucp/ucp-wire'
import type { CustomDomainAgentHandoffPayload } from '../custom-domain-agent-handoff'
import { InspectorCustomDomainSection } from '../InspectorCustomDomainSection'
import { getSettlementPolicyLabel, getVisibilityLabel } from '../ucp-format'
import { InspectorShareLinks, type ShareLinkApi } from './InspectorShareLinks'

function Fact({ label, value }: { label: string; value: string }): React.JSX.Element {
  return (
    <div className="flex items-center justify-between gap-3 px-3 py-1.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-xs text-foreground">{value}</span>
    </div>
  )
}

export function InspectorAccessSection({
  resolved,
  canManage,
  updateResource,
  verifyDomain,
  onResourceUpdated,
  onDelegateDnsToAgent,
  onCloseSurface,
  shareLinks
}: {
  resolved: ResolvedResource
  canManage: boolean
  updateResource: (resourceId: string, patch: UcpUpdateResourceInput) => Promise<NetworkResource>
  verifyDomain: (resourceId: string) => Promise<VerifyCustomDomainResult>
  onResourceUpdated: (resource: NetworkResource) => void
  onDelegateDnsToAgent?: (payload: CustomDomainAgentHandoffPayload) => void | Promise<void>
  onCloseSurface: () => void
  shareLinks?: ShareLinkApi
}): React.JSX.Element {
  const t = useTranslate()
  const resource = resolved.resource
  const taxonomy = resolvePublishTaxonomy(resource)
  const permissions = resolved.effective_permissions
  const yes = t('ucp.inspector.allowed', 'Allowed')
  const no = t('ucp.inspector.notAllowed', 'Not allowed')

  return (
    <div className="flex flex-col gap-3.5" data-inspector-section="access">
      <div className="divide-y divide-border rounded-lg bg-surface-inner">
        <Fact
          label={t('ucp.lens.visibility', 'Visibility')}
          value={getVisibilityLabel(resource.visibility_tier, t)}
        />
        {taxonomy.supportsSettlement ? (
          <Fact
            label={t('ucp.lens.terms', 'Terms')}
            value={getSettlementPolicyLabel(resource.settlement_policy, t)}
          />
        ) : null}
        {permissions && !canManage ? (
          <>
            <Fact
              label={t('ucp.inspector.youCanNegotiate', 'You can negotiate')}
              value={permissions.can_negotiate ? yes : no}
            />
            <Fact
              label={t('ucp.inspector.youCanOrder', 'You can order')}
              value={permissions.can_order ? yes : no}
            />
          </>
        ) : null}
      </div>

      <InspectorCustomDomainSection
        resource={resource}
        canonicalUri={resolved.canonical_uri}
        canManage={canManage}
        updateResource={updateResource}
        verifyDomain={verifyDomain}
        onResourceUpdated={onResourceUpdated}
        onDelegateToAgent={onDelegateDnsToAgent}
        onCloseSurface={onCloseSurface}
      />

      {canManage ? (
        <InspectorShareLinks
          resourceId={resource.resource_id}
          {...(shareLinks ? { api: shareLinks } : {})}
        />
      ) : null}
    </div>
  )
}
