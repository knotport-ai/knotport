import React, { useEffect, useState } from 'react'
import { ShieldCheck, ShoppingBag, Upload } from 'lucide-react'
import { KnotportNetworkIcon } from '@/components/icons/KnotportNetworkIcon'
import { PublishResourceDialog } from '@/components/ucp/PublishResourceDialog'
import { useUcpOwnerHandle } from '@/components/ucp/use-ucp-owner-handle'
import { ucpRpc } from '@/components/ucp/ucp-rpc'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'

export function UcpNetworkStepPanel(): React.JSX.Element {
  const t = useTranslate()
  const ownerHandle = useUcpOwnerHandle()
  const closeModal = useAppStore((s) => s.closeModal)
  const openArtifactsPage = useAppStore((s) => s.openArtifactsPage)
  const [publishOpen, setPublishOpen] = useState(false)
  const [publishedCount, setPublishedCount] = useState(0)

  useEffect(() => {
    if (typeof window.api?.runtime?.call !== 'function') {
      return
    }
    let cancelled = false
    void ucpRpc
      .listResources()
      .then((resources) => {
        if (!cancelled) {
          setPublishedCount(Array.isArray(resources) ? resources.length : 0)
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <div className="max-w-3xl space-y-5">
      <div className="divide-y divide-settings-divider rounded-settings-group border border-border bg-settings-surface">
        <div className="flex items-start gap-3 px-3 py-[9px]">
          <KnotportNetworkIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 space-y-0.5">
            <div className="text-[13px] font-medium text-foreground">
              {t('quickTips.ucp.addressTitle', 'Canonical Knotport Network addresses')}
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t(
                'quickTips.ucp.addressDescription',
                'Publish Content (pages, docs, files) and live Services (stores, bookings, APIs, skills & MCP) under knotport://<handle>/<slug>.'
              )}
            </p>
          </div>
        </div>
        <div className="flex items-start gap-3 px-3 py-[9px]">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 space-y-0.5">
            <div className="text-[13px] font-medium text-foreground">
              {t('quickTips.ucp.visibilityTitle', '5-level visibility tiers')}
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t(
                'quickTips.ucp.visibilityDescription',
                'Control discovery across Private, Selected contacts, Contacts, Group, or Public discoverable.'
              )}
            </p>
          </div>
        </div>
        <div className="flex items-start gap-3 px-3 py-[9px]">
          <ShoppingBag className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 space-y-0.5">
            <div className="text-[13px] font-medium text-foreground">
              {t('quickTips.ucp.checkoutTitle', 'Owner-approval checkout cards')}
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t(
                'quickTips.ucp.checkoutDescription',
                'Other nodes and agents discover your catalog and send owner-approval checkout cards you can approve or decline directly.'
              )}
            </p>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" onClick={() => setPublishOpen(true)}>
          <Upload className="size-3.5" />
          {t('quickTips.ucp.publishButton', 'Publish to Knotport Network')}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            closeModal()
            openArtifactsPage()
          }}
        >
          <KnotportNetworkIcon className="size-3.5" />
          {t('quickTips.ucp.openNetworkButton', 'Open Network')}
        </Button>
        {publishedCount > 0 ? (
          <span className="text-2xs text-muted-foreground tabular-nums">
            {publishedCount === 1
              ? t('quickTips.ucp.oneResource', '1 published resource')
              : t('quickTips.ucp.manyResources', '{{count}} published resources', {
                  count: publishedCount
                })}
          </span>
        ) : null}
      </div>

      {publishOpen ? (
        <PublishResourceDialog
          open={publishOpen}
          onOpenChange={setPublishOpen}
          ownerKind="account"
          ownerHandle={ownerHandle}
          onPublished={() => setPublishedCount((count) => count + 1)}
        />
      ) : null}
    </div>
  )
}
