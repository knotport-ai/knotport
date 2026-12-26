// Ask for access to a published artifact on typed terms: pull files, invoke it or both, a daily
// and total quota, how long the grant lasts and what may be kept. The price is fixed at zero. If the
// owner's policy issues the grant at once the dialog connects it; otherwise it waits for sign-off.
import { useEffect, useState } from 'react'
import { Handshake, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { CopilotBotIcon } from '@/components/icons/CopilotBotIcon'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import type {
  DataRetention,
  GrantAccessMode,
  ShareResolve,
  TypedNegotiation
} from '../../../../../shared/network/network-grant-wire'
import { TERMS_LIMITS } from '../../../../../shared/network/network-terms'
import type { NetworkTermsInput } from '../../../../../shared/rpc-contract/ucp/network-grant-params'
import { formatGrantError } from './grant-error-message'
import { networkGrantRpc, type NetworkGrantRpc } from './network-grant-rpc'
import { SegmentedChoice } from './SegmentedChoice'
import { formatSpan, useGrantWords } from './use-grant-words'

const DURATIONS = [3_600, 86_400, 604_800, 2_592_000] as const

export type NegotiateTarget = {
  resourceId: string
  title: string
  identifier?: string | null
  versionLabel?: string | null
  /** Pins the exact version; otherwise the label, or the latest published one. */
  artifactVersionId?: string | null
}

type Phase = 'form' | 'sending' | 'waiting' | 'connecting'

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
    </div>
  )
}

function count(text: string, min: number, max: number): number | null {
  const value = Number(text)
  return Number.isInteger(value) && value >= min && value <= max ? value : null
}

export function NegotiateTermsDialog({
  open,
  onOpenChange,
  target,
  onAskBot,
  onConnected,
  rpc = networkGrantRpc
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  target: NegotiateTarget
  onAskBot?: () => void
  onConnected?: () => void
  rpc?: Pick<NetworkGrantRpc, 'shareResolve' | 'openNegotiation' | 'connect'>
}): React.JSX.Element {
  const t = useTranslate()
  const words = useGrantWords()
  const L = TERMS_LIMITS
  const [resolved, setResolved] = useState<ShareResolve | null>(null)
  const [phase, setPhase] = useState<Phase>('form')
  const [sent, setSent] = useState<TypedNegotiation | null>(null)
  const [access, setAccess] = useState<GrantAccessMode>('pull')
  const [daily, setDaily] = useState(String(L.dailyQuota.default))
  const [total, setTotal] = useState('')
  const [duration, setDuration] = useState<number>(L.durationSeconds.default)
  const [retention, setRetention] = useState<DataRetention>('unspecified')

  useEffect(() => {
    if (!open) {
      return
    }
    let cancelled = false
    setPhase('form')
    setSent(null)
    void rpc
      .shareResolve(target.resourceId)
      .then((value) => !cancelled && setResolved(value))
      .catch(() => !cancelled && setResolved(null))
    return () => {
      cancelled = true
    }
  }, [open, rpc, target.resourceId])

  const dailyCount = count(daily, L.dailyQuota.min, L.dailyQuota.max)
  const totalCount = total.trim() ? count(total, L.totalQuota.min, L.totalQuota.max) : null
  const valid = dailyCount !== null && (total.trim() === '' || totalCount !== null)
  const activeGrant = resolved?.active_grant_id ?? null

  const connect = async (grantId: string): Promise<void> => {
    setPhase('connecting')
    try {
      const view = await rpc.connect(grantId)
      toast.success(
        view.installation
          ? t('ucp.grants.connectedFiles', 'Connected: {{files}} verified files installed', {
              files: view.installation.files.length
            })
          : t('ucp.grants.connectedInvoke', 'Connected: calls now go through the sandbox')
      )
      onConnected?.()
      onOpenChange(false)
    } catch (err) {
      toast.error(formatGrantError(err, t))
      setPhase('form')
    }
  }

  const send = async (): Promise<void> => {
    if (!valid || dailyCount === null) {
      return
    }
    // The version the card names, else the latest one the share link resolves to when it is the
    // same label, so the request pins an exact version without another lookup.
    const versionId =
      target.artifactVersionId ??
      (resolved && (!target.versionLabel || resolved.latest_version_label === target.versionLabel)
        ? resolved.latest_artifact_version_id
        : null)
    const terms: NetworkTermsInput = {
      ...(versionId
        ? { artifactVersionId: versionId }
        : target.versionLabel
          ? { versionRef: target.versionLabel }
          : {}),
      accessMode: access,
      quotaRequestsPerDay: dailyCount,
      quotaTotalRequests: totalCount,
      durationSeconds: duration,
      dataRetention: retention,
      priceMinor: 0
    }
    setPhase('sending')
    try {
      const { negotiation } = await rpc.openNegotiation(target.resourceId, terms)
      if (negotiation.state === 'grant_issued' && negotiation.grant_id) {
        await connect(negotiation.grant_id)
        return
      }
      setSent(negotiation)
      setPhase('waiting')
    } catch (err) {
      toast.error(formatGrantError(err, t))
      setPhase('form')
    }
  }

  const busy = phase === 'sending' || phase === 'connecting'
  const name = target.identifier ?? target.title
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="form" data-negotiate-dialog={target.resourceId}>
        <DialogHeader>
          <DialogTitle>
            <span className="flex items-center gap-2">
              <Handshake className="size-4 text-muted-foreground" aria-hidden />
              <span>{t('ucp.negotiate.title', 'Request access')}</span>
            </span>
          </DialogTitle>
          <DialogDescription>
            <span className="font-mono">{name}</span>
            {target.versionLabel ? <span className="font-mono">@{target.versionLabel}</span> : null}
            {' · '}
            {resolved?.governance_mode
              ? words.modes[resolved.governance_mode]
              : t('ucp.governance.askEveryTime', 'Ask every time')}
          </DialogDescription>
        </DialogHeader>

        {phase === 'waiting' && sent ? (
          <div data-negotiate-waiting="" className="rounded-lg bg-surface-inner px-3 py-2.5">
            <p className="text-sm text-foreground">
              {t('ucp.negotiate.waiting', 'Sent. The owner decides on these terms.')}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {t(
                'ucp.negotiate.waitingHint',
                'The grant appears in Shared with me once it is issued, ready to connect.'
              )}
            </p>
            <p className="mt-1.5 font-mono text-2xs text-muted-foreground">
              {t('ucp.pending.termsDigest', 'Terms sha256:{{digest}}', {
                digest: sent.terms_sha256.slice(0, 12)
              })}
            </p>
          </div>
        ) : (
          <div className="flex flex-col">
            {activeGrant ? (
              <div className="mb-2 flex items-center justify-between gap-3 rounded-lg bg-surface-inner px-3 py-2">
                <span className="text-xs text-foreground">
                  {t('ucp.negotiate.haveGrant', 'You already have an active grant for this.')}
                </span>
                <Button
                  type="button"
                  size="xs"
                  disabled={busy}
                  data-negotiate-connect-existing=""
                  onClick={() => void connect(activeGrant)}
                >
                  {phase === 'connecting' ? <Loader2 className="size-3 animate-spin" /> : null}
                  {t('ucp.grants.connect', 'Connect')}
                </Button>
              </div>
            ) : null}
            <Field label={t('ucp.negotiate.access', 'Access')}>
              <SegmentedChoice
                name="negotiate-access"
                label={t('ucp.negotiate.access', 'Access')}
                value={access}
                disabled={busy}
                onChange={setAccess}
                options={(['pull', 'invoke', 'both'] as const).map((id) => ({
                  id,
                  label: words.access[id]
                }))}
              />
            </Field>
            <Field label={t('ucp.negotiate.perDay', 'Requests per day')}>
              <Input
                type="number"
                density="compact"
                className="h-7 w-24 text-right"
                min={L.dailyQuota.min}
                max={L.dailyQuota.max}
                value={daily}
                disabled={busy}
                aria-invalid={dailyCount === null || undefined}
                aria-label={t('ucp.negotiate.perDay', 'Requests per day')}
                onChange={(event) => setDaily(event.target.value)}
              />
            </Field>
            <Field label={t('ucp.negotiate.total', 'Total requests')}>
              <Input
                type="number"
                density="compact"
                className="h-7 w-24 text-right"
                min={L.totalQuota.min}
                max={L.totalQuota.max}
                value={total}
                disabled={busy}
                placeholder={t('ucp.negotiate.noLimit', 'No limit')}
                aria-invalid={(total.trim() !== '' && totalCount === null) || undefined}
                aria-label={t('ucp.negotiate.total', 'Total requests')}
                onChange={(event) => setTotal(event.target.value)}
              />
            </Field>
            <Field label={t('ucp.negotiate.duration', 'Grant lasts')}>
              <SegmentedChoice
                name="negotiate-duration"
                label={t('ucp.negotiate.duration', 'Grant lasts')}
                value={String(duration)}
                disabled={busy}
                onChange={(next) => setDuration(Number(next))}
                options={DURATIONS.map((seconds) => ({
                  id: String(seconds),
                  label: formatSpan(seconds, t)
                }))}
              />
            </Field>
            <Field label={t('ucp.negotiate.retention', 'Keep data')}>
              <SegmentedChoice
                name="negotiate-retention"
                label={t('ucp.negotiate.retention', 'Keep data')}
                value={retention}
                disabled={busy}
                onChange={setRetention}
                options={(['none', 'session_only', 'unspecified'] as const).map((id) => ({
                  id,
                  label: words.retention[id]
                }))}
              />
            </Field>
            <Field label={t('ucp.negotiate.price', 'Price')}>
              <span data-negotiate-price="0" className="text-xs text-foreground tabular-nums">
                {t('ucp.negotiate.priceFree', 'Free · $0')}
              </span>
            </Field>
            <p className="pt-1 text-2xs text-muted-foreground">
              {t(
                'ucp.negotiate.priceHint',
                'Grants are free for now. The owner may narrow these terms before approving.'
              )}
            </p>
          </div>
        )}

        <DialogFooter>
          {onAskBot && phase !== 'waiting' ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="mr-auto"
              disabled={busy}
              onClick={() => {
                onAskBot()
                onOpenChange(false)
              }}
            >
              <CopilotBotIcon className="size-3.5" aria-hidden />
              {t('ucp.negotiate.askBot', 'Let my Bot negotiate')}
            </Button>
          ) : null}
          <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            {phase === 'waiting'
              ? t('ucp.negotiate.done', 'Done')
              : t('ucp.common.cancel', 'Cancel')}
          </Button>
          {phase === 'waiting' ? null : (
            <Button
              type="button"
              size="sm"
              disabled={!valid || busy}
              data-negotiate-send=""
              onClick={() => void send()}
            >
              {phase === 'sending' ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
              ) : null}
              {resolved?.caller_can_auto_connect
                ? t('ucp.negotiate.connect', 'Connect')
                : t('ucp.negotiate.send', 'Send request')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
