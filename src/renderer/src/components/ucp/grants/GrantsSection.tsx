// A list of grants for one side: what was granted to this account (Shared with me), or what it
// issued for one resource (the Inspector). Actions go to the local app; a refused call shows the
// server's reason on the row's toast, and every action reloads the list so counters stay live.
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { RAIL_PAGE_GUTTER_X } from '@/components/rail-page/RailPage'
import { useNow } from '@/lib/window-activity/use-now'
import type { NetworkGrant } from '../../../../../shared/network/network-grant-wire'
import { formatGrantError } from './grant-error-message'
import { GrantRow, type GrantRowAction } from './GrantRow'
import { networkGrantRpc, type NetworkGrantRpc } from './network-grant-rpc'
import { useGrantWords } from './use-grant-words'
import { useNetworkAccessChanges, useNetworkSignInKey } from './use-network-access-changes'

export type GrantsSectionProps = {
  /** Which side of the grant this account is on. */
  side: 'granted_to_me' | 'granted_by_me'
  resourceId?: string
  title: string
  emptyText: string
  refreshSignal?: number
  /** Rows sit in a rail page (gutters) or inside a dialog section (none). */
  inset?: boolean
  /** The heading's type, to match the page the section sits on. */
  headingClassName?: string
  rpc?: Pick<NetworkGrantRpc, 'listGrants' | 'connect' | 'pause' | 'resume' | 'revoke'>
}

/** Each sign-in has its own, so no grant of one account shows under another. */
export function GrantsSection(props: GrantsSectionProps): React.JSX.Element {
  return <SignInGrants key={useNetworkSignInKey()} {...props} />
}

function SignInGrants({
  side,
  resourceId,
  title,
  emptyText,
  refreshSignal = 0,
  inset = false,
  headingClassName = 'text-xs font-medium text-muted-foreground',
  rpc = networkGrantRpc
}: GrantsSectionProps): React.JSX.Element {
  const t = useTranslate()
  const words = useGrantWords()
  const nowMs = useNow(60_000)
  const [grants, setGrants] = useState<NetworkGrant[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<{ id: string; action: GrantRowAction } | null>(null)
  const [connected, setConnected] = useState<ReadonlySet<string>>(new Set())

  const changes = useNetworkAccessChanges()
  const asked = useRef(0)

  const load = useCallback(async () => {
    const ask = ++asked.current
    // An answer that a later read overtook is out of date.
    const isLatest = (): boolean => ask === asked.current
    try {
      const page = await rpc.listGrants({ role: side, ...(resourceId ? { resourceId } : {}) })
      if (isLatest()) {
        setGrants(page.grants)
        setError(null)
      }
    } catch (err) {
      if (isLatest()) {
        setError(formatGrantError(err, t))
      }
    }
  }, [resourceId, side, rpc, t])

  useEffect(() => {
    void load()
  }, [load, refreshSignal, changes])

  const act = async (grant: NetworkGrant, action: GrantRowAction): Promise<void> => {
    setBusy({ id: grant.id, action })
    try {
      if (action === 'connect') {
        const result = await rpc.connect(grant.id)
        setConnected((prev) => new Set(prev).add(grant.id))
        toast.success(
          result.installation
            ? t('ucp.grants.connectedFiles', 'Connected: {{files}} verified files installed', {
                files: result.installation.files.length
              })
            : t('ucp.grants.connectedInvoke', 'Connected: calls now go through the sandbox')
        )
      } else if (action === 'revoke') {
        await rpc.revoke(grant.id)
        toast.success(t('ucp.grants.revoked', 'Access revoked'))
      } else {
        await (action === 'pause' ? rpc.pause(grant.id) : rpc.resume(grant.id))
      }
      await load()
    } catch (err) {
      toast.error(formatGrantError(err, t))
    } finally {
      setBusy(null)
    }
  }

  const gutter = inset ? RAIL_PAGE_GUTTER_X : 'px-0'
  return (
    <section data-grants-section={side} className="flex flex-col">
      <h3 className={cn('pt-3 pb-1', headingClassName, gutter)}>
        {title}
        {grants && grants.length > 0 ? (
          <span className="ml-1.5 tabular-nums">{grants.length}</span>
        ) : null}
      </h3>
      {error ? (
        <p role="status" className={cn('py-2 text-xs text-muted-foreground', gutter)}>
          {error}
        </p>
      ) : grants && grants.length === 0 ? (
        <p className={cn('py-2 text-xs text-muted-foreground', gutter)}>{emptyText}</p>
      ) : (
        <div className={inset ? '' : '-mx-3 [&>div]:px-3'}>
          {(grants ?? []).map((grant) => (
            <GrantRow
              key={grant.id}
              grant={grant}
              issued={side === 'granted_by_me'}
              words={words}
              nowMs={nowMs}
              busy={busy?.id === grant.id ? busy.action : null}
              connected={connected.has(grant.id)}
              onAction={(action) => void act(grant, action)}
            />
          ))}
        </div>
      )}
    </section>
  )
}
