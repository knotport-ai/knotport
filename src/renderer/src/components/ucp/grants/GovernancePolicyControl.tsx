// How a resource's access requests are decided: ask every time, or issue grants automatically
// within caps. The caps (highest risk tier R0 or R1, daily quota, longest duration, audience) are
// compact inline controls; an automatic mode with a cap missing still sends requests to the owner.
import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import {
  GOVERNANCE_MODES,
  type GovernanceAudience,
  type GovernanceMode,
  type GovernancePolicy
} from '../../../../../shared/network/network-grant-wire'
import { formatGrantError } from './grant-error-message'
import { networkGrantRpc, type NetworkGrantRpc } from './network-grant-rpc'
import { SegmentedChoice } from './SegmentedChoice'
import { formatSpan, useGrantWords } from './use-grant-words'

const DURATIONS = [3_600, 86_400, 604_800, 2_592_000] as const
/** Only R0 and R1 can be issued without the owner; R2 and R3 always wait. */
const AUTO_TIERS = ['R0', 'R1'] as const

type Draft = {
  mode: GovernanceMode
  risk: 'R0' | 'R1'
  daily: string
  duration: number
  audience: GovernanceAudience
}

function draftOf(policy: GovernancePolicy): Draft {
  return {
    mode: policy.governance_mode,
    risk: policy.auto_max_risk_tier === 'R0' ? 'R0' : 'R1',
    daily: String(policy.auto_max_daily_quota ?? 100),
    duration: policy.auto_max_duration_seconds ?? 86_400,
    audience: policy.auto_allowed_audience ?? 'contacts'
  }
}

function Cap({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
    </div>
  )
}

export function GovernancePolicyControl({
  resourceId,
  rpc = networkGrantRpc
}: {
  resourceId: string
  rpc?: Pick<NetworkGrantRpc, 'getPolicy' | 'setPolicy'>
}): React.JSX.Element {
  const t = useTranslate()
  const words = useGrantWords()
  const [saved, setSaved] = useState<Draft | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void rpc
      .getPolicy(resourceId)
      .then((policy) => {
        if (!cancelled) {
          setSaved(draftOf(policy))
          setDraft(draftOf(policy))
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(formatGrantError(err, t))
        }
      })
    return () => {
      cancelled = true
    }
  }, [resourceId, rpc, t])

  if (error) {
    return <p className="text-xs text-muted-foreground">{error}</p>
  }
  if (!draft || !saved) {
    return <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-hidden />
  }
  const daily = Number.parseInt(draft.daily, 10)
  const dailyValid = Number.isInteger(daily) && daily >= 1 && daily <= 10_000
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved)
  const automatic = draft.mode !== 'ask_every_time'
  const update = (patch: Partial<Draft>) =>
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev))

  const save = async (): Promise<void> => {
    setSaving(true)
    try {
      const policy = await rpc.setPolicy(resourceId, {
        mode: draft.mode,
        ...(automatic
          ? {
              maxRiskTier: draft.risk,
              dailyQuota: daily,
              maxDurationSeconds: draft.duration,
              audience: draft.audience
            }
          : {})
      })
      setSaved(draftOf(policy))
      setDraft(draftOf(policy))
      toast.success(t('ucp.governance.saved', 'Access policy saved'))
    } catch (err) {
      toast.error(formatGrantError(err, t))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div data-governance-policy={draft.mode} className="flex flex-col gap-1.5">
      <SegmentedChoice
        name="governance-mode"
        label={t('ucp.governance.title', 'Access requests')}
        value={draft.mode}
        options={GOVERNANCE_MODES.map((id) => ({ id, label: words.modes[id] }))}
        onChange={(mode) => update({ mode })}
      />
      <p className="text-2xs leading-relaxed text-muted-foreground">
        {automatic
          ? t(
              'ucp.governance.autoHint',
              'R0 and R1 requests within every cap get a grant at once; R2, R3 and anything over a cap wait for you.'
            )
          : t('ucp.governance.askHint', 'Every request waits for you to approve or decline.')}
      </p>
      {automatic ? (
        <div className="flex flex-col" data-governance-caps="">
          <Cap label={t('ucp.governance.maxRisk', 'Highest risk')}>
            <SegmentedChoice
              name="governance-risk"
              label={t('ucp.governance.maxRisk', 'Highest risk')}
              value={draft.risk}
              // Tier codes read the same in every language.
              options={AUTO_TIERS.map((id) => ({ id, label: id }))}
              onChange={(risk) => update({ risk })}
            />
          </Cap>
          <Cap label={t('ucp.governance.dailyQuota', 'Daily quota')}>
            <Input
              type="number"
              min={1}
              max={10_000}
              value={draft.daily}
              aria-invalid={!dailyValid}
              aria-label={t('ucp.governance.dailyQuota', 'Daily quota')}
              onChange={(event) => update({ daily: event.target.value })}
              density="compact"
              className="w-20 text-right"
            />
          </Cap>
          <Cap label={t('ucp.governance.maxDuration', 'Longest grant')}>
            <SegmentedChoice
              name="governance-duration"
              label={t('ucp.governance.maxDuration', 'Longest grant')}
              value={String(draft.duration)}
              options={DURATIONS.map((seconds) => ({
                id: String(seconds),
                label: formatSpan(seconds, t)
              }))}
              onChange={(value) => update({ duration: Number(value) })}
            />
          </Cap>
          <Cap label={t('ucp.governance.audience', 'Who')}>
            <SegmentedChoice
              name="governance-audience"
              label={t('ucp.governance.audience', 'Who')}
              value={draft.audience}
              options={[
                { id: 'contacts', label: t('ucp.governance.contacts', 'Contacts') },
                { id: 'public', label: t('ucp.governance.public', 'Anyone') }
              ]}
              onChange={(audience) => update({ audience })}
            />
          </Cap>
        </div>
      ) : null}
      {dirty ? (
        <div className="flex justify-end gap-1">
          <Button type="button" variant="ghost" size="xs" onClick={() => setDraft(saved)}>
            {t('ucp.common.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            size="xs"
            disabled={saving || (automatic && !dailyValid)}
            data-governance-save=""
            onClick={() => void save()}
          >
            {saving ? <Loader2 className="size-3 animate-spin" aria-hidden /> : null}
            {t('ucp.governance.save', 'Save policy')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
