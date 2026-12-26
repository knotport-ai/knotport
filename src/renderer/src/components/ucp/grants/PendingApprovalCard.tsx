// The owner's approval card for one pending item. A typed negotiation shows who asks for which
// version, a deterministic terms line, the terms digest, the risk tier and the time left; the
// owner can narrow it with presets (24 h, 50/day, pull only) before Approve & issue grant, which
// this device signs (`kp-ucp-mandate/v1`), or decline. A discussion sign-off shows its final draft.
import { useState } from 'react'
import { Handshake, Loader2, MessagesSquare } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { PendingApproval } from '../../../../../shared/network/network-grant-wire'
import {
  TIGHTEN_PRESETS,
  combineOverrides,
  readTypedTerms,
  tightenPresetOverride,
  type TightenPreset
} from '../../../../../shared/network/network-terms'
import { previewEffectiveTerms } from '../../../../../shared/network/network-terms-normalize'
import { formatTimeLeft, type GrantWords } from './use-grant-words'

export type PendingDecision =
  | { kind: 'approve'; presets: TightenPreset[] }
  | { kind: 'decline' }
  | { kind: 'approve_discussion' }

function summaryText(item: PendingApproval, key: string): string | null {
  const value = item.artifact_summary?.[key]
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 120) : null
}

export function pendingResourceId(item: PendingApproval): string | null {
  return summaryText(item, 'resource_id')
}

export function PendingApprovalCard({
  item,
  words,
  nowMs,
  busy,
  onDecide
}: {
  item: PendingApproval
  words: GrantWords
  nowMs: number
  busy: PendingDecision['kind'] | null
  onDecide: (decision: PendingDecision) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [presets, setPresets] = useState<TightenPreset[]>([])
  const who =
    item.counterparty?.display_name ?? t('ucp.pending.someone', 'Someone on Knotport Network')
  const expiresMs = item.expires_at ? Date.parse(item.expires_at) - nowMs : Number.NaN
  const left = Number.isFinite(expiresMs)
    ? t('ucp.pending.timeLeft', '{{span}} left', { span: formatTimeLeft(expiresMs / 1000, t) })
    : null
  const spinner = (kind: PendingDecision['kind']) =>
    busy === kind ? <Loader2 className="size-3 animate-spin" aria-hidden /> : null
  const discussion = item.kind === 'discussion_signoff'
  const Glyph = discussion ? MessagesSquare : Handshake
  const terms = item.typed_terms ?? {}
  const view = readTypedTerms(item.typed_terms)
  const title = summaryText(item, 'title') ?? summaryText(item, 'slug') ?? item.topic ?? ''
  const version = summaryText(item, 'version_label') ?? view.versionLabel
  const presetLabels: Record<TightenPreset, string> = {
    day: t('ucp.pending.preset24h', '24 h'),
    fifty_per_day: t('ucp.pending.preset50', '50/day'),
    pull_only: t('ucp.pending.presetPullOnly', 'Pull only')
  }
  // The line shows the terms as they will be signed, with the chosen presets laid on.
  const signed = readTypedTerms(
    previewEffectiveTerms(
      terms,
      combineOverrides(presets.map((preset) => tightenPresetOverride(preset, terms)))
    )
  )

  return (
    <div
      data-pending-kind={item.kind}
      data-pending-id={item.id}
      className="flex items-start gap-3 rounded-lg bg-surface-inner px-3 py-2.5"
    >
      <div className="flex size-7 shrink-0 items-center justify-center rounded-md bg-background/60 text-muted-foreground">
        <Glyph className="size-3.5" aria-hidden />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline gap-1.5">
          <span className="truncate text-[13px] font-medium text-foreground">
            {discussion
              ? t('ucp.pending.discussionTitle', '{{who}} · {{topic}}', { who, topic: title })
              : t('ucp.pending.negotiationTitle', '{{who}} asks for {{title}}', { who, title })}
          </span>
          {version ? (
            <span className="shrink-0 font-mono text-2xs text-muted-foreground">@{version}</span>
          ) : null}
          <span className="ml-auto flex shrink-0 items-center gap-1.5 text-2xs text-muted-foreground tabular-nums">
            {item.risk_tier ? <Badge variant="compactMuted">{item.risk_tier}</Badge> : null}
            {left}
          </span>
        </div>
        {discussion ? (
          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
            {item.discussion?.final_draft ?? ''}
          </p>
        ) : (
          <>
            <p data-pending-terms="" className="mt-1 text-xs text-foreground/90 tabular-nums">
              {words.termsLine(signed)}
            </p>
            {item.terms_sha256 ? (
              <p className="mt-0.5 font-mono text-2xs text-muted-foreground">
                {t('ucp.pending.termsDigest', 'Terms sha256:{{digest}}', {
                  digest: item.terms_sha256.slice(0, 12)
                })}
                {item.requires_biometric
                  ? ` · ${t('ucp.pending.biometric', 'Needs a biometric check')}`
                  : ''}
              </p>
            ) : null}
          </>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-1">
          {discussion ? null : (
            <>
              <span className="mr-1 text-2xs text-muted-foreground">
                {t('ucp.pending.tighten', 'Tighten')}
              </span>
              {TIGHTEN_PRESETS.map((preset) => {
                const applies = tightenPresetOverride(preset, terms) !== null
                const on = presets.includes(preset)
                return (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={on}
                    disabled={!applies || busy !== null}
                    data-pending-preset={preset}
                    onClick={() =>
                      setPresets((prev) =>
                        on ? prev.filter((entry) => entry !== preset) : [...prev, preset]
                      )
                    }
                    className={cn(
                      'h-6 rounded-md px-2 text-2xs font-medium transition-colors disabled:pointer-events-none disabled:opacity-40',
                      on
                        ? 'bg-accent text-foreground'
                        : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
                    )}
                  >
                    {presetLabels[preset]}
                  </button>
                )
              })}
            </>
          )}
          <span className="ml-auto flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={busy !== null || discussion}
              hidden={discussion}
              data-pending-decline=""
              onClick={() => onDecide({ kind: 'decline' })}
            >
              {spinner('decline')}
              {t('ucp.pending.decline', 'Decline')}
            </Button>
            <Button
              type="button"
              size="xs"
              disabled={busy !== null}
              data-pending-approve=""
              onClick={() =>
                onDecide(discussion ? { kind: 'approve_discussion' } : { kind: 'approve', presets })
              }
            >
              {spinner(discussion ? 'approve_discussion' : 'approve')}
              {discussion
                ? t('ucp.pending.approveDraft', 'Approve final draft')
                : t('ucp.pending.approveGrant', 'Approve & issue grant')}
            </Button>
          </span>
        </div>
      </div>
    </div>
  )
}
