// The owner's unlisted share links for one resource: make one (read-only, or allowed to
// negotiate), copy it while it is shown, and revoke any link that should stop working.
import { useCallback, useEffect, useState } from 'react'
import { Check, Copy, Link2, Loader2, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { SmartTruncate } from '@/components/ui/smart-truncate'
import { useTranslate } from '@/i18n/use-translate'
import type { UnlistedTokenCreated, UnlistedTokenView } from '../../../../../shared/ucp/ucp-wire'
import { formatKnotportNetworkError } from '../ucp-error-message'
import { ucpShareLinkRpc } from '../ucp-share-link-rpc'
import { copyInspectorText, formatInspectorDate } from './inspector-format'

export type ShareLinkApi = Pick<typeof ucpShareLinkRpc, 'list' | 'create' | 'revoke'>

function ShareLinkRow({
  link,
  busy,
  onRevoke
}: {
  link: UnlistedTokenView
  busy: boolean
  onRevoke: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const expires = formatInspectorDate(link.expires_at)
  const revoked = Boolean(link.revoked_at)
  return (
    <div
      data-inspector-share-link={link.token_id}
      className="flex items-center justify-between gap-2 px-3 py-1.5"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span className="truncate text-xs text-foreground">
          {link.label || t('ucp.inspector.shareLinkUnnamed', 'Share link')}
        </span>
        {link.can_negotiate ? (
          <Badge variant="compactMuted">{t('ucp.inspector.canNegotiate', 'Can negotiate')}</Badge>
        ) : null}
        {link.can_order ? (
          <Badge variant="compactMuted">{t('ucp.inspector.canOrder', 'Can order')}</Badge>
        ) : null}
        <span className="text-2xs text-muted-foreground tabular-nums">
          {t('ucp.inspector.shareLinkUses', '{{count}} uses', {
            count: link.use_count,
            defaultValue_one: '{{count}} use'
          })}
          {expires ? ` · ${t('ucp.inspector.expires', 'Expires {{date}}', { date: expires })}` : ''}
        </span>
      </div>
      {revoked ? (
        <span className="shrink-0 text-2xs text-muted-foreground">
          {t('ucp.inspector.revoked', 'Revoked')}
        </span>
      ) : (
        <Button type="button" variant="ghost" size="xs" disabled={busy} onClick={onRevoke}>
          {t('ucp.inspector.revoke', 'Revoke')}
        </Button>
      )}
    </div>
  )
}

export function InspectorShareLinks({
  resourceId,
  api = ucpShareLinkRpc
}: {
  resourceId: string
  api?: ShareLinkApi
}): React.JSX.Element {
  const t = useTranslate()
  const [links, setLinks] = useState<UnlistedTokenView[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [canNegotiate, setCanNegotiate] = useState(false)
  const [created, setCreated] = useState<UnlistedTokenCreated | null>(null)
  const [copied, setCopied] = useState(false)

  const load = useCallback(async () => {
    try {
      setLinks(await api.list(resourceId))
      setError(null)
    } catch (err) {
      setError(formatKnotportNetworkError(err, 'inspect', t))
    }
  }, [api, resourceId, t])

  useEffect(() => {
    void load()
  }, [load])

  const run = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true)
    try {
      await work()
      await load()
    } catch (err) {
      toast.error(formatKnotportNetworkError(err, 'update', t))
    } finally {
      setBusy(false)
    }
  }

  const copyCreated = async (url: string): Promise<void> => {
    try {
      await copyInspectorText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 1_500)
    } catch {
      toast.error(t('artifacts.network.copyFailed', 'Could not copy link'))
    }
  }

  return (
    <div className="flex flex-col gap-1.5" data-inspector-share-links="">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Link2 className="size-3.5" aria-hidden />
          {t('ucp.inspector.shareLinks', 'Share links')}
        </span>
        <div className="flex items-center gap-2">
          <label className="inline-flex items-center gap-1.5 text-2xs text-muted-foreground">
            <Switch size="compact" checked={canNegotiate} onCheckedChange={setCanNegotiate} />
            {t('ucp.inspector.canNegotiate', 'Can negotiate')}
          </label>
          <Button
            type="button"
            variant="secondary-pill"
            size="xs"
            disabled={busy}
            data-inspector-share-link-create=""
            onClick={() =>
              void run(async () => {
                setCreated(await api.create(resourceId, { canNegotiate }))
              })
            }
          >
            {busy ? (
              <Loader2 className="size-3 animate-spin" aria-hidden />
            ) : (
              <Plus className="size-3" aria-hidden />
            )}
            {t('ucp.inspector.newShareLink', 'New link')}
          </Button>
        </div>
      </div>
      {created ? (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-surface-inner px-3 py-2">
          <div className="min-w-0">
            <SmartTruncate
              mode="url"
              text={created.share_https_url}
              className="font-mono text-xs text-foreground"
            />
            <span className="text-2xs text-muted-foreground">
              {t('ucp.inspector.shareLinkOnce', 'Copy it now; the link is shown only once.')}
            </span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-label={t('artifacts.network.copyUri', 'Copy address')}
            onClick={() => void copyCreated(created.share_https_url)}
          >
            {copied ? (
              <Check className="size-3.5" aria-hidden />
            ) : (
              <Copy className="size-3.5" aria-hidden />
            )}
          </Button>
        </div>
      ) : null}
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      {links && links.length > 0 ? (
        <div className="divide-y divide-border rounded-lg bg-surface-inner">
          {links.map((link) => (
            <ShareLinkRow
              key={link.token_id}
              link={link}
              busy={busy}
              onRevoke={() =>
                void run(async () => {
                  await api.revoke(resourceId, link.token_id)
                })
              }
            />
          ))}
        </div>
      ) : links ? (
        <p className="text-xs text-muted-foreground">
          {t('ucp.inspector.noShareLinks', 'No share links yet.')}
        </p>
      ) : null}
    </div>
  )
}
