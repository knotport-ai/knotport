import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { Link2, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import { RailPage, RailPageBody } from '@/components/rail-page/RailPage'
import {
  RailPageHeader,
  RailPagePrimaryButton,
  RailPageRefreshButton,
  RailPageSecondaryButton
} from '@/components/rail-page/RailPageHeader'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { formatKnotportNetworkError } from '@/components/ucp/ucp-error-message'
import { PublishResourceDialog } from '@/components/ucp/PublishResourceDialog'
import { UcpResourceInspectorDialog } from '@/components/ucp/UcpResourceInspectorDialog'
import { useUcpOwnerHandle } from '@/components/ucp/use-ucp-owner-handle'
import {
  ucpRpc,
  type PublishResourceRpcInput,
  type PublishResourceRpcResult,
  type UcpDiscoverRpcParams
} from '@/components/ucp/ucp-rpc'
import type { DiscoveryItem, NetworkResource } from '../../../../shared/ucp/ucp-wire'
import {
  listExternalArtifactLinks,
  removeExternalArtifactLink,
  type ExternalArtifactLink
} from './external-artifact-links'
import { ShareExternalLinkDialog } from './ShareExternalLinkDialog'
import { ArtifactsMyTab } from './ArtifactsMyTab'
import { ArtifactsDiscoverTab } from './ArtifactsDiscoverTab'
import { usePeople } from '@/components/people/use-people'
import {
  SharedWithMeTab as ScopedSharesTab,
  useCollaborationShares
} from './scoped-shares/SharedWithMeTab'
import { SharedWithMeTab } from '@/components/shared-spaces/SharedWithMeTab'
import { sharedSpacesApiFromWindow } from '@/components/shared-spaces/shared-spaces-api'
import type { SharedSpacesApi } from '@/components/shared-spaces/shared-spaces-model'

type ArtifactsTab = 'discover' | 'mine' | 'shared'

export type ArtifactsPageProps = {
  initialTab?: ArtifactsTab
  listResources?: () => Promise<NetworkResource[]>
  archiveResource?: (resourceId: string) => Promise<NetworkResource>
  discoverResources?: (params?: UcpDiscoverRpcParams) => Promise<DiscoveryItem[]>
  publishResource?: (input: PublishResourceRpcInput) => Promise<PublishResourceRpcResult>
  sharedSpacesApi?: SharedSpacesApi | null
}

const NO_CONTACTS: readonly never[] = []

export default function ArtifactsPage({
  initialTab = 'discover',
  listResources = ucpRpc.listResources,
  archiveResource = ucpRpc.archiveResource,
  discoverResources = ucpRpc.discoverResources,
  publishResource = ucpRpc.publishResource,
  sharedSpacesApi
}: ArtifactsPageProps = {}): React.JSX.Element {
  const t = useTranslate()
  const closePage = useAppStore((state) => state.closeArtifactsPage)
  const authStatus = useAppStore((state) => state.knotportProfileAuthStatus)
  const openSettingsPage = useAppStore((state) => state.openSettingsPage)
  const openSettingsTarget = useAppStore((state) => state.openSettingsTarget)
  const ownerHandle = useUcpOwnerHandle()
  const signedIn = authStatus?.state === 'connected'
  const { snapshot } = usePeople()
  const accountId = signedIn && snapshot.kind === 'ready' ? snapshot.accountId : null
  const canShare = useCollaborationShares(accountId)
  const spacesApi = useMemo(
    () => (sharedSpacesApi === undefined ? sharedSpacesApiFromWindow() : sharedSpacesApi),
    [sharedSpacesApi]
  )
  const contacts = snapshot.kind === 'ready' ? snapshot.contacts : NO_CONTACTS
  const viewerName = useAppStore(
    (state) =>
      state.knotportProfileAuthStatus?.cloud?.displayName?.trim() ||
      state.knotportProfileAuthStatus?.cloud?.email ||
      null
  )
  const sharedAvailable = (signedIn && spacesApi !== null) || canShare
  const pageId = useId()

  const [activeTab, setActiveTab] = useState<ArtifactsTab>(initialTab)
  const [resources, setResources] = useState<NetworkResource[]>([])
  const [externalLinks, setExternalLinks] = useState<ExternalArtifactLink[]>(() =>
    listExternalArtifactLinks()
  )
  const [loadingMine, setLoadingMine] = useState(false)
  const [loadingDiscover, setLoadingDiscover] = useState(false)
  const [discoverRefreshSignal, setDiscoverRefreshSignal] = useState(0)
  const [sharedRefreshSignal, setSharedRefreshSignal] = useState(0)
  const [loadingShared, setLoadingShared] = useState(false)
  const [busyResourceId, setBusyResourceId] = useState<string | null>(null)
  const [shareLinkOpen, setShareLinkOpen] = useState(false)
  const [publishOpen, setPublishOpen] = useState(false)
  const [editingResource, setEditingResource] = useState<NetworkResource | null>(null)
  const [inspectingResource, setInspectingResource] = useState<NetworkResource | null>(null)

  const openAccountSettings = useCallback((): void => {
    openSettingsTarget({ pane: 'knotport-account', repoId: null })
    openSettingsPage()
  }, [openSettingsPage, openSettingsTarget])

  const loadMyArtifacts = useCallback(async (): Promise<void> => {
    setExternalLinks(listExternalArtifactLinks())
    setLoadingMine(true)
    try {
      const listed = await listResources()
      setResources(Array.isArray(listed) ? listed.filter((item) => item.status !== 'archived') : [])
    } catch {
      // Offline or unauthenticated hosts gracefully fall back to local external links.
      setResources([])
    } finally {
      setLoadingMine(false)
    }
  }, [listResources])

  useEffect(() => {
    void loadMyArtifacts()
  }, [loadMyArtifacts, signedIn])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape' || event.defaultPrevented) {
        return
      }
      if (shareLinkOpen || publishOpen || editingResource || inspectingResource) {
        return
      }
      const target = event.target
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        (target instanceof HTMLElement && target.isContentEditable)
      ) {
        event.preventDefault()
        target.blur()
        return
      }
      event.preventDefault()
      closePage()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [closePage, editingResource, inspectingResource, publishOpen, shareLinkOpen])

  const handleUnpublishResource = useCallback(
    async (resource: NetworkResource): Promise<void> => {
      setBusyResourceId(resource.resource_id)
      try {
        await archiveResource(resource.resource_id)
        setResources((prev) => prev.filter((item) => item.resource_id !== resource.resource_id))
        toast.success(t('artifacts.network.unpublished', 'Resource unpublished'))
      } catch (err) {
        toast.error(formatKnotportNetworkError(err, 'unpublish', t))
      } finally {
        setBusyResourceId(null)
      }
    },
    [archiveResource, t]
  )

  const handleRemoveExternalLink = useCallback(
    (id: string): void => {
      const remaining = removeExternalArtifactLink(id)
      setExternalLinks(remaining)
      toast.success(t('artifacts.network.linkRemoved', 'Link removed'))
    },
    [t]
  )

  const handleSavedExternalLink = useCallback(
    (saved: ExternalArtifactLink, publishedResource?: NetworkResource | null): void => {
      setExternalLinks((prev) => [saved, ...prev.filter((item) => item.id !== saved.id)])
      if (publishedResource) {
        setResources((prev) => [
          publishedResource,
          ...prev.filter((item) => item.resource_id !== publishedResource.resource_id)
        ])
      }
      setActiveTab('mine')
    },
    []
  )

  const handlePublishedResource = useCallback((resource: NetworkResource): void => {
    setResources((prev) => [
      resource,
      ...prev.filter((item) => item.resource_id !== resource.resource_id)
    ])
    setEditingResource(null)
    setActiveTab('mine')
  }, [])

  const myCount = resources.length + externalLinks.length
  const shownTab = activeTab === 'shared' && !sharedAvailable ? 'discover' : activeTab
  const refreshBusy =
    shownTab === 'mine' ? loadingMine : shownTab === 'shared' ? loadingShared : loadingDiscover

  return (
    <RailPage as="main" id={pageId} tabIndex={-1} className="outline-none">
      <RailPageHeader
        title={t('auto.components.artifacts.ArtifactsPage.title', 'Network')}
        scope={
          <Tabs
            value={shownTab}
            onValueChange={(value) => {
              if (value === 'discover' || value === 'mine' || value === 'shared') {
                setActiveTab(value)
              }
            }}
          >
            <TabsList size="segmented">
              <TabsTrigger value="discover">
                {t('artifacts.network.tabDiscover', 'Discover')}
              </TabsTrigger>
              {sharedAvailable ? (
                <TabsTrigger value="shared">
                  {t('collaboration.shares.sharedWithMe', 'Shared with me')}
                </TabsTrigger>
              ) : null}
              <TabsTrigger value="mine">
                <span>{t('artifacts.network.tabMine', 'My published')}</span>{' '}
                <span
                  data-artifacts-mine-count=""
                  className="text-2xs font-normal tabular-nums text-muted-foreground"
                >
                  {myCount}
                </span>
              </TabsTrigger>
            </TabsList>
          </Tabs>
        }
        actions={
          <>
            <RailPageSecondaryButton
              icon={<Link2 className="size-3.5" aria-hidden />}
              label={t('artifacts.network.shareLinkButton', 'Share link')}
              aria-label={t('artifacts.network.shareLinkButton', 'Share link')}
              onClick={() => setShareLinkOpen(true)}
            />
            <RailPagePrimaryButton
              icon={<Upload className="size-3.5" aria-hidden />}
              label={t('artifacts.network.publishButton', 'Publish')}
              aria-label={t('artifacts.network.publishButton', 'Publish')}
              onClick={() => {
                setEditingResource(null)
                setPublishOpen(true)
              }}
            />
            <RailPageRefreshButton
              label={t('auto.components.artifacts.ArtifactsPage.refresh', 'Refresh')}
              busy={refreshBusy}
              onRefresh={() => {
                if (shownTab === 'mine') {
                  void loadMyArtifacts()
                } else if (shownTab === 'shared') {
                  setSharedRefreshSignal((n) => n + 1)
                } else {
                  setDiscoverRefreshSignal((n) => n + 1)
                }
              }}
            />
          </>
        }
      />

      <RailPageBody>
        {shownTab === 'mine' ? (
          <ArtifactsMyTab
            resources={resources}
            externalLinks={externalLinks}
            signedIn={signedIn}
            loading={loadingMine}
            busyResourceId={busyResourceId}
            onOpenPublish={() => {
              setEditingResource(null)
              setPublishOpen(true)
            }}
            onOpenShareLink={() => setShareLinkOpen(true)}
            onInspectResource={(resource) => setInspectingResource(resource)}
            onEditResource={(resource) => {
              setEditingResource(resource)
              setPublishOpen(true)
            }}
            onUnpublishResource={(resource) => void handleUnpublishResource(resource)}
            onRemoveExternalLink={handleRemoveExternalLink}
          />
        ) : shownTab === 'shared' ? (
          <SharedWithMeTab
            api={spacesApi}
            signedIn={signedIn}
            contacts={contacts}
            viewerName={viewerName}
            onOpenAccountSettings={openAccountSettings}
            refreshSignal={sharedRefreshSignal}
            onRefreshingChange={setLoadingShared}
            sharesPane={
              canShare && accountId ? (
                <ScopedSharesTab
                  key={accountId}
                  accountId={accountId}
                  refreshSignal={sharedRefreshSignal}
                />
              ) : null
            }
          />
        ) : (
          <ArtifactsDiscoverTab
            signedIn={signedIn}
            refreshSignal={discoverRefreshSignal}
            onOpenAccountSettings={openAccountSettings}
            onOpenShareLink={() => setShareLinkOpen(true)}
            discoverResources={discoverResources}
            onLoadingChange={setLoadingDiscover}
          />
        )}
      </RailPageBody>

      <ShareExternalLinkDialog
        open={shareLinkOpen}
        onOpenChange={setShareLinkOpen}
        signedIn={signedIn}
        onSaved={handleSavedExternalLink}
        publishResource={publishResource}
      />

      {publishOpen ? (
        <PublishResourceDialog
          open={publishOpen}
          onOpenChange={(next) => {
            setPublishOpen(next)
            if (!next) {
              setEditingResource(null)
            }
          }}
          ownerKind="account"
          ownerHandle={ownerHandle}
          existingResource={editingResource}
          onPublished={handlePublishedResource}
          publishResource={publishResource}
        />
      ) : null}

      {inspectingResource ? (
        <UcpResourceInspectorDialog
          open
          initialResource={inspectingResource}
          isOwner
          onOpenChange={(next) => {
            if (!next) {
              setInspectingResource(null)
            }
          }}
          onResourceUpdated={(updated) => {
            setInspectingResource(updated)
            setResources((prev) =>
              prev.map((item) => (item.resource_id === updated.resource_id ? updated : item))
            )
          }}
        />
      ) : null}
    </RailPage>
  )
}
