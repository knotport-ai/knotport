import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { Link2, Upload } from 'lucide-react'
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
import { PublishResourceDialog } from '@/components/ucp/PublishResourceDialog'
import { UcpResourceInspectorDialog } from '@/components/ucp/UcpResourceInspectorDialog'
import { useUcpOwnerHandle } from '@/components/ucp/use-ucp-owner-handle'
import { askBotToSearchNetwork } from '@/components/ucp/ucp-bot-handoff'
import {
  ucpRpc,
  type PublishResourceRpcInput,
  type PublishResourceRpcResult,
  type UcpDiscoverRpcParams
} from '@/components/ucp/ucp-rpc'
import type { DiscoveryItem, NetworkResource } from '../../../../shared/ucp/ucp-wire'
import type { ExternalArtifactLink } from './external-artifact-links'
import { artifactAccountIdentity } from './useArtifactPagination'
import { useMyPublished } from './use-my-published'
import {
  usePublishedElsewhere,
  type ListArtifacts,
  type ListSkillShares
} from './use-published-elsewhere'
import { ShareExternalLinkDialog } from './ShareExternalLinkDialog'
import { OwnerPendingPane, ReceivedGrantsPane } from '@/components/ucp/grants/GrantPanels'
import {
  useNetworkAccountKey,
  useNetworkSignInKey
} from '@/components/ucp/grants/use-network-access-changes'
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
  listArtifacts?: ListArtifacts
  listSkillShares?: ListSkillShares
  sharedSpacesApi?: SharedSpacesApi | null
}

/** Everything on the page is one account's, so another one starts over, on the same tab. */
export default function ArtifactsPage({
  initialTab = 'discover',
  ...props
}: ArtifactsPageProps = {}): React.JSX.Element {
  const [activeTab, setActiveTab] = useState<ArtifactsTab>(initialTab)
  return (
    <AccountArtifactsPage
      key={useNetworkAccountKey()}
      {...props}
      activeTab={activeTab}
      setActiveTab={setActiveTab}
    />
  )
}

function AccountArtifactsPage({
  activeTab,
  setActiveTab,
  listResources = ucpRpc.listResources,
  archiveResource = ucpRpc.archiveResource,
  discoverResources = ucpRpc.discoverResources,
  publishResource = ucpRpc.publishResource,
  listArtifacts,
  listSkillShares,
  sharedSpacesApi
}: Omit<ArtifactsPageProps, 'initialTab'> & {
  activeTab: ArtifactsTab
  setActiveTab: (tab: ArtifactsTab) => void
}): React.JSX.Element {
  const t = useTranslate()
  const closePage = useAppStore((state) => state.closeArtifactsPage)
  const authStatus = useAppStore((state) => state.knotportProfileAuthStatus)
  const ownerHandle = useUcpOwnerHandle()
  const signedIn = authStatus?.state === 'connected'
  const { snapshot } = usePeople()
  const accountId = signedIn && snapshot.kind === 'ready' ? snapshot.accountId : null
  const canShare = useCollaborationShares(accountId)
  const spacesApi = useMemo(
    () => (sharedSpacesApi === undefined ? sharedSpacesApiFromWindow() : sharedSpacesApi),
    [sharedSpacesApi]
  )
  const viewerName = useAppStore(
    (state) =>
      state.knotportProfileAuthStatus?.cloud?.displayName?.trim() ||
      state.knotportProfileAuthStatus?.cloud?.email ||
      null
  )
  const sharedAvailable = (signedIn && spacesApi !== null) || canShare
  const pageId = useId()

  const mine = useMyPublished({ signedIn, listResources, archiveResource })
  const [mineRefreshSignal, setMineRefreshSignal] = useState(0)
  const elsewhere = usePublishedElsewhere({
    signedIn,
    refreshSignal: mineRefreshSignal,
    ...(listArtifacts ? { listArtifacts } : {}),
    ...(listSkillShares ? { listSkillShares } : {})
  })
  const [loadingDiscover, setLoadingDiscover] = useState(false)
  const [discoverRefreshSignal, setDiscoverRefreshSignal] = useState(0)
  // The same person may sign in again without the page ever showing them signed out.
  const discoverSignInKey = useNetworkSignInKey()
  const [sharedRefreshSignal, setSharedRefreshSignal] = useState(0)
  const [loadingShared, setLoadingShared] = useState(false)
  const [shareLinkOpen, setShareLinkOpen] = useState(false)
  const [publishOpen, setPublishOpen] = useState(false)
  const [editingResource, setEditingResource] = useState<NetworkResource | null>(null)
  const [inspectingResource, setInspectingResource] = useState<NetworkResource | null>(null)

  const loadMyArtifacts = useCallback((): void => {
    void mine.load()
    setMineRefreshSignal((n) => n + 1)
  }, [mine])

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

  const handleSavedExternalLink = useCallback(
    (saved: ExternalArtifactLink, publishedResource?: NetworkResource | null): void => {
      mine.addExternalLink(saved)
      if (publishedResource) {
        mine.upsertResource(publishedResource)
      }
      setActiveTab('mine')
    },
    [mine, setActiveTab]
  )

  const handlePublishedResource = useCallback(
    (resource: NetworkResource): void => {
      mine.upsertResource(resource)
      setEditingResource(null)
      setActiveTab('mine')
    },
    [mine, setActiveTab]
  )

  const openPublish = (): void => {
    setEditingResource(null)
    setPublishOpen(true)
  }

  const myCount =
    mine.resources.length +
    mine.externalLinks.length +
    elsewhere.artifacts.length +
    elsewhere.skillShares.length
  const shownTab = activeTab === 'shared' && !sharedAvailable ? 'discover' : activeTab
  const refreshBusy =
    shownTab === 'mine' ? mine.loading : shownTab === 'shared' ? loadingShared : loadingDiscover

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
                <span>{t('artifacts.network.tabMine', 'My published')}</span>
                {!(mine.error && myCount === 0) ? (
                  <>
                    {' '}
                    <span
                      data-artifacts-mine-count=""
                      className="text-2xs font-normal tabular-nums text-muted-foreground"
                    >
                      {myCount}
                    </span>
                  </>
                ) : null}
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
              onClick={openPublish}
            />
            <RailPageRefreshButton
              label={t('auto.components.artifacts.ArtifactsPage.refresh', 'Refresh')}
              busy={refreshBusy}
              onRefresh={() => {
                if (shownTab === 'mine') {
                  loadMyArtifacts()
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
            resources={mine.resources}
            externalLinks={mine.externalLinks}
            artifacts={elsewhere.artifacts}
            skillShares={elsewhere.skillShares}
            signedIn={signedIn}
            loading={mine.loading}
            error={mine.error}
            elsewhereError={elsewhere.error}
            onRetry={loadMyArtifacts}
            busyResourceId={mine.busyResourceId}
            onOpenPublish={openPublish}
            onOpenShareLink={() => setShareLinkOpen(true)}
            onInspectResource={(resource) => setInspectingResource(resource)}
            onEditResource={(resource) => {
              setEditingResource(resource)
              setPublishOpen(true)
            }}
            onUnpublishResource={(resource) => void mine.unpublish(resource)}
            onRemoveExternalLink={(id) => void mine.removeExternalLink(id)}
            leadingPane={signedIn ? <OwnerPendingPane refreshSignal={mineRefreshSignal} /> : null}
          />
        ) : shownTab === 'shared' ? (
          <SharedWithMeTab
            api={spacesApi}
            signedIn={signedIn}
            viewerName={viewerName}
            refreshSignal={sharedRefreshSignal}
            onRefreshingChange={setLoadingShared}
            sharesPane={
              signedIn ? (
                <>
                  <ReceivedGrantsPane refreshSignal={sharedRefreshSignal} />
                  {canShare && accountId ? (
                    <ScopedSharesTab
                      key={accountId}
                      accountId={accountId}
                      refreshSignal={sharedRefreshSignal}
                    />
                  ) : null}
                </>
              ) : null
            }
          />
        ) : (
          <ArtifactsDiscoverTab
            key={discoverSignInKey}
            accountIdentity={artifactAccountIdentity(authStatus)}
            refreshSignal={discoverRefreshSignal}
            onOpenShareLink={() => setShareLinkOpen(true)}
            onOpenPublish={openPublish}
            onAskBot={(query) => void askBotToSearchNetwork(query)}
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
            mine.replaceResource(updated)
          }}
        />
      ) : null}
    </RailPage>
  )
}
