// State behind My published: this account's Network resources, the share links saved on this
// computer, and the confirmed actions that take something off the network.
import { useCallback, useContext, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { formatKnotportNetworkError } from '@/components/ucp/ucp-error-message'
import { useTranslate } from '@/i18n/use-translate'
import type { NetworkResource } from '../../../../shared/ucp/ucp-wire'
import {
  listExternalArtifactLinks,
  removeExternalArtifactLink,
  type ExternalArtifactLink
} from './external-artifact-links'

export function useMyPublished({
  signedIn,
  listResources,
  archiveResource
}: {
  signedIn: boolean
  listResources: () => Promise<NetworkResource[]>
  archiveResource: (resourceId: string) => Promise<NetworkResource>
}) {
  const t = useTranslate()
  const confirm = useContext(ConfirmationDialogContext)
  const [resources, setResources] = useState<NetworkResource[]>([])
  const [externalLinks, setExternalLinks] = useState<ExternalArtifactLink[]>(() =>
    listExternalArtifactLinks()
  )
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busyResourceId, setBusyResourceId] = useState<string | null>(null)

  const ask = useCallback(
    async (title: string, description: string, confirmLabel: string): Promise<boolean> =>
      confirm
        ? confirm({ title, description, confirmLabel, confirmVariant: 'destructive' })
        : window.confirm(`${title}\n\n${description}`),
    [confirm]
  )

  const load = useCallback(async (): Promise<void> => {
    setExternalLinks(listExternalArtifactLinks())
    setLoading(true)
    try {
      const listed = await listResources()
      setResources(Array.isArray(listed) ? listed.filter((item) => item.status !== 'archived') : [])
      setError(null)
    } catch {
      // Say so instead of showing an empty list as if nothing were published.
      setResources([])
      setError(
        t(
          'artifacts.network.mineLoadFailed',
          "Couldn't reach Knotport Network. Showing only what this computer has saved."
        )
      )
    } finally {
      setLoading(false)
    }
  }, [listResources, t])

  useEffect(() => {
    void load()
  }, [load, signedIn])

  const unpublish = useCallback(
    async (resource: NetworkResource): Promise<void> => {
      const confirmed = await ask(
        t('artifacts.network.unpublishConfirmTitle', 'Unpublish "{{title}}"?', {
          title: resource.title
        }),
        t(
          'artifacts.network.unpublishConfirmBody',
          'Its address and share links stop working and Bots stop answering for it. You can publish it again later.'
        ),
        t('artifacts.network.unpublishConfirm', 'Unpublish')
      )
      if (!confirmed) {
        return
      }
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
    [archiveResource, ask, t]
  )

  /** A link published to the network is unpublished with it, so removing it leaves nothing reachable. */
  const removeExternalLink = useCallback(
    async (id: string): Promise<void> => {
      const link = externalLinks.find((item) => item.id === id)
      const resourceId = link?.publishedResourceId ?? null
      if (resourceId) {
        const confirmed = await ask(
          t('artifacts.network.removePublishedLinkTitle', 'Remove "{{title}}"?', {
            title: link?.title ?? ''
          }),
          t(
            'artifacts.network.removePublishedLinkBody',
            'This link is also published on Knotport Network. Removing it unpublishes it there too.'
          ),
          t('artifacts.network.removeLinkConfirm', 'Remove and unpublish')
        )
        if (!confirmed) {
          return
        }
        try {
          await archiveResource(resourceId)
          setResources((prev) => prev.filter((item) => item.resource_id !== resourceId))
        } catch (err) {
          toast.error(formatKnotportNetworkError(err, 'unpublish', t))
          return
        }
      }
      setExternalLinks(removeExternalArtifactLink(id))
      toast.success(t('artifacts.network.linkRemoved', 'Link removed'))
    },
    [archiveResource, ask, externalLinks, t]
  )

  const upsertResource = useCallback((resource: NetworkResource): void => {
    setResources((prev) => [
      resource,
      ...prev.filter((item) => item.resource_id !== resource.resource_id)
    ])
  }, [])

  const replaceResource = useCallback((updated: NetworkResource): void => {
    setResources((prev) =>
      prev.map((item) => (item.resource_id === updated.resource_id ? updated : item))
    )
  }, [])

  const addExternalLink = useCallback((saved: ExternalArtifactLink): void => {
    setExternalLinks((prev) => [saved, ...prev.filter((item) => item.id !== saved.id)])
  }, [])

  return {
    resources,
    externalLinks,
    loading,
    error,
    busyResourceId,
    load,
    unpublish,
    removeExternalLink,
    upsertResource,
    replaceResource,
    addExternalLink
  }
}
