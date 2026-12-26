// Resource Detail & Inspector dialog opened by `knotport://` deep links or by clicking
// a published resource in Network / My artifacts.
import { useCallback, useEffect, useState } from 'react'
import { Globe, Loader2 } from 'lucide-react'
import { CopilotBotIcon } from '@/components/icons/CopilotBotIcon'
import { useAppStore } from '@/store'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTranslate } from '@/i18n/use-translate'
import { closeUcpDeepLink, type UcpDeepLinkTarget } from '@/lib/ucp-deep-link'
import type {
  ArtifactVersion,
  ArtifactVersionList
} from '../../../../shared/network/artifact-registry-wire'
import { resolvePublishedResourceAddresses } from '../../../../shared/ucp/ucp-resource-defaults'
import type {
  NetworkResource,
  ResolvedResource,
  ResourceAnalytics,
  UcpUpdateResourceInput,
  VerifyCustomDomainResult
} from '../../../../shared/ucp/ucp-wire'
import type { CustomDomainAgentHandoffPayload } from './custom-domain-agent-handoff'
import {
  InspectorGovernancePanel,
  InspectorIssuedGrants,
  InspectorNegotiateButton
} from './grants/GrantPanels'
import { InspectorAccessSection } from './inspector/InspectorAccessSection'
import { InspectorContractSection } from './inspector/InspectorContractSection'
import { InspectorOverviewSection } from './inspector/InspectorOverviewSection'
import type { ShareLinkApi } from './inspector/InspectorShareLinks'
import { InspectorVersionsSection } from './inspector/InspectorVersionsSection'
import { useInspectorArtifact } from './inspector/use-inspector-artifact'
import { networkArtifactRpc } from './network-artifact-rpc'
import { ResourceAnalyticsSection, type AnalyticsWindowDays } from './ResourceAnalyticsSection'
import { formatKnotportNetworkError } from './ucp-error-message'
import { ucpRpc } from './ucp-rpc'

export const INSPECTOR_SECTIONS = [
  'overview',
  'contract',
  'access',
  'versions',
  'activity'
] as const
export type InspectorSection = (typeof INSPECTOR_SECTIONS)[number]

export type UcpResourceInspectorDialogProps = {
  open: boolean
  target?: UcpDeepLinkTarget | null
  initialResource?: NetworkResource | null
  isOwner?: boolean
  onOpenChange?: (open: boolean) => void
  onResourceUpdated?: (resource: NetworkResource) => void
  resolveUri?: (uri: string, token?: string) => Promise<ResolvedResource>
  updateResource?: (resourceId: string, patch: UcpUpdateResourceInput) => Promise<NetworkResource>
  verifyDomain?: (resourceId: string) => Promise<VerifyCustomDomainResult>
  getResourceAnalytics?: (
    resourceId: string,
    days?: AnalyticsWindowDays
  ) => Promise<ResourceAnalytics>
  onDelegateDnsToAgent?: (payload: CustomDomainAgentHandoffPayload) => void | Promise<void>
  onStartWithBot?: (resolved: ResolvedResource) => void | Promise<void>
  /** The section shown when the dialog opens. */
  initialSection?: InspectorSection
  listVersions?: (resourceId: string) => Promise<ArtifactVersionList>
  getVersion?: (resourceId: string, versionRef: string) => Promise<ArtifactVersion>
  deprecateVersion?: (resourceId: string, versionId: string) => Promise<ArtifactVersion>
  shareLinks?: ShareLinkApi
}

/** A resource the server sent without addresses shows none, rather than a guessed one that does not resolve. */
function buildResolvedFromResource(resource: NetworkResource): ResolvedResource {
  const addresses = resolvePublishedResourceAddresses(resource)
  return {
    resource,
    canonical_uri: addresses.canonicalUri ?? '',
    https_url: addresses.httpsUrl ?? '',
    ucp_profile_url: addresses.ucpProfileUrl ?? '',
    host_online: true,
    catalog_edge_cache: null
  }
}

export function UcpResourceInspectorDialog({
  open,
  target = null,
  initialResource = null,
  isOwner = false,
  onOpenChange,
  onResourceUpdated,
  resolveUri = ucpRpc.resolveUri,
  updateResource = ucpRpc.updateResource,
  verifyDomain = ucpRpc.verifyDomain,
  getResourceAnalytics = ucpRpc.getResourceAnalytics,
  onDelegateDnsToAgent,
  onStartWithBot,
  initialSection = 'overview',
  listVersions = networkArtifactRpc.listVersions,
  getVersion = networkArtifactRpc.getVersion,
  deprecateVersion = networkArtifactRpc.deprecateVersion,
  shareLinks
}: UcpResourceInspectorDialogProps): React.JSX.Element {
  const t = useTranslate()
  const viewerAccountId = useAppStore((s) => s.knotportProfileAuthStatus?.cloud?.userId ?? null)
  const [loading, setLoading] = useState(!initialResource)
  const [error, setError] = useState<string | null>(null)
  const [resolved, setResolved] = useState<ResolvedResource | null>(() =>
    initialResource ? buildResolvedFromResource(initialResource) : null
  )
  const [section, setSection] = useState<InspectorSection>(initialSection)
  const [analyticsDays, setAnalyticsDays] = useState<AnalyticsWindowDays>(7)
  const [analytics, setAnalytics] = useState<ResourceAnalytics | null>(null)
  const [analyticsLoading, setAnalyticsLoading] = useState(false)
  const [analyticsError, setAnalyticsError] = useState<string | null>(null)
  const [analyticsAllowed, setAnalyticsAllowed] = useState(isOwner)

  useEffect(() => {
    if (!open) {
      return
    }
    if (initialResource) {
      setResolved(buildResolvedFromResource(initialResource))
      setLoading(false)
      setError(null)
      setAnalyticsAllowed(isOwner)
      return
    }
    if (!target) {
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    setError(null)
    void resolveUri(target.formatted.knotportUri, target.token)
      .then((res) => {
        if (!cancelled) {
          setResolved(res)
          setLoading(false)
          if (isOwner || (viewerAccountId && res.resource.owner_account_id === viewerAccountId)) {
            setAnalyticsAllowed(true)
          }
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(formatKnotportNetworkError(err, 'inspect', t))
          setLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [initialResource, isOwner, open, resolveUri, t, target, viewerAccountId])

  const activeResource = resolved?.resource ?? null
  const resourceId = activeResource?.resource_id ?? null
  // Ownership comes from the caller or the signed-in account, never from fields a listing happens to carry.
  const canManage =
    isOwner || (viewerAccountId !== null && activeResource?.owner_account_id === viewerAccountId)
  const artifact = useInspectorArtifact(open, resourceId, { listVersions, getVersion })

  useEffect(() => {
    if (open) {
      setSection(initialSection)
    }
  }, [initialSection, open])

  const loadAnalytics = useCallback(
    async (id: string, days: AnalyticsWindowDays) => {
      setAnalyticsLoading(true)
      setAnalyticsError(null)
      try {
        setAnalytics(await getResourceAnalytics(id, days))
        setAnalyticsAllowed(true)
      } catch (err) {
        const raw = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase()
        if (!canManage && (raw.includes('403') || raw.includes('forbidden'))) {
          setAnalyticsAllowed(false)
          setAnalytics(null)
        } else {
          setAnalyticsError(formatKnotportNetworkError(err, 'analytics', t))
        }
      } finally {
        setAnalyticsLoading(false)
      }
    },
    [canManage, getResourceAnalytics, t]
  )

  useEffect(() => {
    if (!open || !resourceId || (!canManage && !analyticsAllowed)) {
      return
    }
    void loadAnalytics(resourceId, analyticsDays)
  }, [analyticsAllowed, analyticsDays, canManage, loadAnalytics, open, resourceId])

  const handleOpenChange = (next: boolean): void => {
    if (!next && target) {
      closeUcpDeepLink()
    }
    onOpenChange?.(next)
  }

  const handleResourceUpdated = (updated: NetworkResource): void => {
    setResolved((prev) => (prev ? { ...prev, resource: updated } : prev))
    onResourceUpdated?.(updated)
  }

  const subtitleUri =
    resolved?.canonical_uri ?? target?.formatted.knotportUri ?? initialResource?.canonical_uri ?? ''
  const sectionLabels: Record<InspectorSection, string> = {
    overview: t('ucp.inspector.sectionOverview', 'Overview'),
    contract: t('ucp.inspector.sectionContract', 'Contract'),
    access: t('ucp.inspector.sectionAccess', 'Access & terms'),
    versions: t('ucp.inspector.sectionVersions', 'Versions'),
    activity: t('ucp.inspector.sectionActivity', 'Activity')
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-2xl" scrollable>
        <DialogHeader>
          <DialogTitle>
            <span className="inline-flex items-center gap-2">
              <Globe className="size-4 text-muted-foreground" aria-hidden />
              <span>
                {activeResource?.title ??
                  t('ucp.inspector.title', 'Inspect Knotport Network resource')}
              </span>
            </span>
          </DialogTitle>
          {subtitleUri ? (
            <DialogDescription>
              <span className="font-mono text-xs">{subtitleUri}</span>
            </DialogDescription>
          ) : null}
        </DialogHeader>

        {loading ? (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            <span>{t('ucp.inspector.loading', 'Resolving resource manifest…')}</span>
          </div>
        ) : error ? (
          <div
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-sm text-destructive"
          >
            {error}
          </div>
        ) : resolved && activeResource && resourceId ? (
          <Tabs
            value={section}
            onValueChange={(next) =>
              setSection(INSPECTOR_SECTIONS.find((id) => id === next) ?? 'overview')
            }
          >
            <TabsList variant="tonal" size="segmented" data-inspector-tabs="">
              {INSPECTOR_SECTIONS.map((id) => (
                <TabsTrigger key={id} value={id} data-inspector-tab={id}>
                  {sectionLabels[id]}
                </TabsTrigger>
              ))}
            </TabsList>
            <TabsContent value="overview">
              <InspectorOverviewSection
                resolved={resolved}
                envelope={artifact.envelope}
                digest={artifact.latest?.manifest_digest ?? null}
              />
            </TabsContent>
            <TabsContent value="contract">
              <InspectorContractSection resolved={resolved} envelope={artifact.envelope} />
            </TabsContent>
            <TabsContent value="access">
              <InspectorAccessSection
                resolved={resolved}
                canManage={canManage}
                updateResource={updateResource}
                verifyDomain={verifyDomain}
                onResourceUpdated={handleResourceUpdated}
                onDelegateDnsToAgent={onDelegateDnsToAgent}
                onCloseSurface={() => handleOpenChange(false)}
                {...(shareLinks ? { shareLinks } : {})}
              />
              {canManage && artifact.latest ? (
                <InspectorGovernancePanel resourceId={resourceId} />
              ) : null}
            </TabsContent>
            <TabsContent value="versions">
              <InspectorVersionsSection
                resourceId={resourceId}
                artifact={artifact}
                canManage={canManage}
                deprecateVersion={deprecateVersion}
              />
            </TabsContent>
            <TabsContent value="activity">
              {canManage && artifact.latest ? (
                <InspectorIssuedGrants resourceId={resourceId} />
              ) : null}
              {canManage || analyticsAllowed ? (
                <ResourceAnalyticsSection
                  analytics={analytics}
                  days={analyticsDays}
                  onDaysChange={setAnalyticsDays}
                  loading={analyticsLoading}
                  error={analyticsError}
                  onRetry={() => void loadAnalytics(resourceId, analyticsDays)}
                />
              ) : (
                <p className="text-xs text-muted-foreground" data-inspector-section="activity">
                  {t(
                    'ucp.inspector.activityOwnerOnly',
                    'Only the owner sees who visited and called it.'
                  )}
                </p>
              )}
            </TabsContent>
          </Tabs>
        ) : null}

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => handleOpenChange(false)}>
            {t('ucp.common.close', 'Close')}
          </Button>
          {resolved && resourceId && !canManage && artifact.latest ? (
            <InspectorNegotiateButton
              target={{
                resourceId,
                title: activeResource?.title ?? resourceId,
                identifier: artifact.envelope?.artifact_id ?? null,
                versionLabel: artifact.latest.version_label,
                artifactVersionId: artifact.latest.id
              }}
            />
          ) : null}
          {resolved && onStartWithBot ? (
            <Button
              type="button"
              data-inspector-start-with-bot=""
              onClick={() => {
                void onStartWithBot(resolved)
                handleOpenChange(false)
              }}
            >
              <CopilotBotIcon className="size-3.5" aria-hidden />
              {t('ucp.inspector.startWithBot', 'Start with Bot')}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
