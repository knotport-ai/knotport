// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '@/i18n/I18nProvider'
import {
  NetworkGrantWire,
  PendingApprovalWire,
  ShareResolveWire,
  type GovernancePolicy
} from '../../../../../shared/network/network-grant-wire'
import { GovernancePolicyControl } from './GovernancePolicyControl'
import { GrantsSection } from './GrantsSection'
import { NegotiateTermsDialog } from './NegotiateTermsDialog'
import { PendingApprovalsSection } from './PendingApprovalsSection'

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), toast) }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function grant(overrides: Record<string, unknown> = {}) {
  return NetworkGrantWire.parse({
    id: 'grant-1',
    resource_id: 'res-1',
    artifact_version_id: 'ver-1',
    manifest_digest: 'a'.repeat(64),
    grantor_account_id: 'acct-1',
    grantee_account_id: 'acct-2',
    access_mode: 'both',
    quota_requests_per_day: 100,
    remaining_daily_quota: 60,
    used_daily_requests: 40,
    used_total_requests: 140,
    status: 'active',
    expires_at: '2099-01-01T00:00:00Z',
    artifact_version: {
      id: 'ver-1',
      version_label: '1.0.0',
      manifest_digest: 'a'.repeat(64),
      risk_tier: 'R1',
      title: 'PDF tools'
    },
    counterparty: { account_id: 'acct-2', display_name: 'Rin' },
    ...overrides
  })
}

function grantsRpc(list = [grant()]) {
  return {
    listGrants: vi.fn().mockResolvedValue({ grants: list }),
    connect: vi
      .fn()
      .mockResolvedValue({ grant: list[0], installation: null, runtimeBinding: true }),
    pause: vi.fn().mockResolvedValue(list[0]),
    resume: vi.fn().mockResolvedValue(list[0]),
    revoke: vi.fn().mockResolvedValue(list[0])
  }
}

const wrap = (node: React.ReactNode) => render(<I18nProvider>{node}</I18nProvider>)

describe('GrantsSection', () => {
  it('shows issued grants with usage and asks twice before revoking', async () => {
    const rpc = grantsRpc()
    wrap(
      <GrantsSection
        side="granted_by_me"
        resourceId="res-1"
        title="Issued"
        emptyText="None"
        rpc={rpc}
      />
    )
    const row = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-grant-id="grant-1"]')
      expect(found).toBeTruthy()
      return found!
    })
    expect(rpc.listGrants).toHaveBeenCalledWith({ role: 'granted_by_me', resourceId: 'res-1' })
    expect(row.textContent).toContain('Used 40 of 100 today · 140 in all')
    expect(row.textContent).toContain('To Rin')
    // An issuer pauses or revokes; it never connects.
    expect(row.querySelector('[data-grant-connect]')).toBeNull()
    fireEvent.click(within(row).getByRole('button', { name: 'Pause' }))
    await waitFor(() => expect(rpc.pause).toHaveBeenCalledWith('grant-1'))
    fireEvent.click(within(row).getByRole('button', { name: 'Revoke' }))
    expect(rpc.revoke).not.toHaveBeenCalled()
    fireEvent.click(within(row).getByRole('button', { name: 'Revoke now' }))
    await waitFor(() => expect(rpc.revoke).toHaveBeenCalledWith('grant-1'))
  })

  it('connects a received grant and reports where calls go', async () => {
    const rpc = grantsRpc()
    wrap(<GrantsSection side="granted_to_me" title="Grants" emptyText="None" rpc={rpc} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Connect' }))
    await waitFor(() => expect(rpc.connect).toHaveBeenCalledWith('grant-1'))
    expect(toast.success).toHaveBeenCalledWith('Connected: calls now go through the sandbox')
  })

  it('offers no Connect on a revoked grant and says the empty case', async () => {
    const rpc = grantsRpc([grant({ status: 'revoked' })])
    wrap(<GrantsSection side="granted_to_me" title="Grants" emptyText="None" rpc={rpc} />)
    await waitFor(() =>
      expect(document.querySelector('[data-grant-status="revoked"]')).toBeTruthy()
    )
    expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull()
    cleanup()
    wrap(
      <GrantsSection side="granted_to_me" title="Grants" emptyText="None yet" rpc={grantsRpc([])} />
    )
    expect(await screen.findByText('None yet')).toBeTruthy()
  })

  it('rounds time left to days, groups large counts and drops quota from stopped grants', async () => {
    const inSixDays = new Date(Date.now() + 6 * 86_400_000 + 15 * 3_600_000).toISOString()
    const rpc = grantsRpc([
      grant({ id: 'live', expires_at: inSixDays, used_total_requests: 9_870 }),
      grant({ id: 'stopped', status: 'revoked' })
    ])
    wrap(<GrantsSection side="granted_by_me" title="Issued" emptyText="None" rpc={rpc} />)
    const live = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-grant-id="live"]')
      expect(found).toBeTruthy()
      return found!
    })
    expect(live.textContent).toContain('Expires in 6 d')
    expect(live.textContent).toContain('9,870 in all')
    const stopped = document.querySelector<HTMLElement>('[data-grant-id="stopped"]')!
    expect(stopped.textContent).not.toContain('today')
  })
})

const NEGOTIATION_ITEM = PendingApprovalWire.parse({
  kind: 'ucp_negotiation',
  id: 'neg-1',
  version: 3,
  terms_sha256: 'e'.repeat(64),
  risk_tier: 'R2',
  typed_terms: {
    access_mode: 'both',
    quota_requests_per_day: 500,
    duration_seconds: 604_800,
    price_minor: 0
  },
  artifact_summary: { resource_id: 'res-1', title: 'PDF tools', version_label: '1.0.0' },
  counterparty: { account_id: 'acct-2', display_name: 'Rin' },
  expires_at: '2099-01-01T00:00:00Z',
  requires_biometric: true
})

const PINS = { expectedVersion: 3, termsSha256: 'e'.repeat(64) }

describe('PendingApprovalsSection', () => {
  it('shows a deterministic terms line and approves with the chosen presets', async () => {
    const rpc = {
      listPending: vi.fn().mockResolvedValue({ items: [NEGOTIATION_ITEM] }),
      approve: vi.fn().mockResolvedValue({}),
      decline: vi.fn().mockResolvedValue({})
    }
    wrap(<PendingApprovalsSection rpc={rpc} />)
    const card = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-pending-id="neg-1"]')
      expect(found).toBeTruthy()
      return found!
    })
    const line = () => card.querySelector('[data-pending-terms]')?.textContent
    expect(line()).toBe('Pull and invoke · 500/day · 7 d · Free')
    expect(card.textContent).toContain('Rin asks for PDF tools')
    expect(card.textContent).toContain('Needs a biometric check')
    fireEvent.click(within(card).getByRole('button', { name: '24 h' }))
    fireEvent.click(within(card).getByRole('button', { name: 'Pull only' }))
    // The line shows the terms as they will be signed.
    expect(line()).toBe('Pull files · 500/day · 1 d · Free')
    fireEvent.click(within(card).getByRole('button', { name: 'Approve & issue grant' }))
    await waitFor(() =>
      expect(rpc.approve).toHaveBeenCalledWith('res-1', 'neg-1', PINS, ['day', 'pull_only'])
    )
  })

  it('refuses a counter-offer that landed mid-read and shows the newer terms', async () => {
    const newer = PendingApprovalWire.parse({
      ...NEGOTIATION_ITEM,
      version: 4,
      terms_sha256: 'f'.repeat(64),
      typed_terms: { ...NEGOTIATION_ITEM.typed_terms, quota_requests_per_day: 5_000 }
    })
    const rpc = {
      listPending: vi
        .fn()
        .mockResolvedValueOnce({ items: [NEGOTIATION_ITEM] })
        .mockResolvedValue({ items: [newer] }),
      approve: vi
        .fn()
        .mockRejectedValue(new Error('The negotiation changed (409) since these terms were shown')),
      decline: vi.fn()
    }
    wrap(<PendingApprovalsSection rpc={rpc} />)
    const card = await screen.findByText('Rin asks for PDF tools')
    const root = card.closest<HTMLElement>('[data-pending-id]')!
    fireEvent.click(within(root).getByRole('button', { name: 'Approve & issue grant' }))
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'These terms changed while you were reading. Look at them again before you decide.'
      )
    )
    // Only the version the card showed was sent, and the card now shows the newer offer.
    expect(rpc.approve).toHaveBeenCalledWith('res-1', 'neg-1', PINS, [])
    await waitFor(() =>
      expect(document.querySelector('[data-pending-terms]')?.textContent).toContain('5,000/day')
    )
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('disables a preset that would not narrow and declines on request', async () => {
    const narrow = PendingApprovalWire.parse({
      ...NEGOTIATION_ITEM,
      typed_terms: { access_mode: 'pull', quota_requests_per_day: 20, duration_seconds: 3_600 }
    })
    const rpc = {
      listPending: vi.fn().mockResolvedValue({ items: [narrow] }),
      approve: vi.fn(),
      decline: vi.fn().mockResolvedValue({})
    }
    wrap(<PendingApprovalsSection rpc={rpc} />)
    const card = await screen.findByText('Rin asks for PDF tools')
    const root = card.closest<HTMLElement>('[data-pending-id]')!
    for (const name of ['24 h', '50/day', 'Pull only']) {
      expect(within(root).getByRole('button', { name }).hasAttribute('disabled')).toBe(true)
    }
    fireEvent.click(within(root).getByRole('button', { name: 'Decline' }))
    await waitFor(() => expect(rpc.decline).toHaveBeenCalledWith('res-1', 'neg-1', PINS))
    expect(rpc.approve).not.toHaveBeenCalled()
  })

  it('shows only the requests for one resource in its Inspector', async () => {
    const other = PendingApprovalWire.parse({
      ...NEGOTIATION_ITEM,
      id: 'neg-2',
      artifact_summary: { resource_id: 'res-9', title: 'Other' }
    })
    const rpc = {
      listPending: vi.fn().mockResolvedValue({ items: [NEGOTIATION_ITEM, other] }),
      approve: vi.fn(),
      decline: vi.fn()
    }
    wrap(<PendingApprovalsSection rpc={rpc} resourceId="res-1" />)
    await waitFor(() => expect(document.querySelector('[data-pending-id="neg-1"]')).toBeTruthy())
    expect(document.querySelector('[data-pending-id="neg-2"]')).toBeNull()
  })
})

describe('GovernancePolicyControl', () => {
  const POLICY: GovernancePolicy = {
    governance_mode: 'ask_every_time',
    auto_max_risk_tier: null,
    auto_max_daily_quota: null,
    auto_allowed_audience: null,
    auto_max_duration_seconds: null
  }

  it('shows caps only for an automatic mode and saves them together', async () => {
    const rpc = {
      getPolicy: vi.fn().mockResolvedValue(POLICY),
      setPolicy: vi.fn().mockResolvedValue({ ...POLICY, governance_mode: 'auto_within_policy' })
    }
    wrap(<GovernancePolicyControl resourceId="res-1" rpc={rpc} />)
    fireEvent.click(await screen.findByRole('radio', { name: 'Auto within policy' }))
    expect(document.querySelector('[data-governance-caps]')).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: 'R0' }))
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Daily quota' }), {
      target: { value: '50' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save policy' }))
    await waitFor(() =>
      expect(rpc.setPolicy).toHaveBeenCalledWith('res-1', {
        mode: 'auto_within_policy',
        maxRiskTier: 'R0',
        dailyQuota: 50,
        maxDurationSeconds: 86_400,
        audience: 'contacts'
      })
    )
  })

  it('offers no R2 or R3 cap, since those always wait for the owner', async () => {
    const rpc = {
      getPolicy: vi.fn().mockResolvedValue({ ...POLICY, governance_mode: 'auto_within_policy' }),
      setPolicy: vi.fn()
    }
    wrap(<GovernancePolicyControl resourceId="res-1" rpc={rpc} />)
    await screen.findByRole('radio', { name: 'R1' })
    expect(screen.queryByRole('radio', { name: 'R2' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save policy' })).toBeNull()
  })
})

describe('NegotiateTermsDialog', () => {
  const resolve = (overrides: Record<string, unknown> = {}) =>
    ShareResolveWire.parse({
      resource_id: 'res-1',
      latest_artifact_version_id: 'ver-7',
      latest_version_label: '1.0.0',
      caller_can_auto_connect: true,
      ...overrides
    })
  const open = async (versionLabel: string) => {
    const rpc = {
      shareResolve: vi.fn().mockResolvedValue(resolve()),
      openNegotiation: vi.fn().mockResolvedValue({
        negotiation: { state: 'awaiting_signoff', terms_sha256: 'e'.repeat(64) },
        created: true
      }),
      connect: vi.fn()
    }
    wrap(
      <NegotiateTermsDialog
        open
        onOpenChange={() => {}}
        target={{ resourceId: 'res-1', title: 'PDF tools', versionLabel }}
        rpc={rpc}
      />
    )
    // The button reads Connect once the share link has resolved.
    fireEvent.click(await screen.findByRole('button', { name: 'Connect' }))
    await waitFor(() => expect(rpc.openNegotiation).toHaveBeenCalled())
    return rpc.openNegotiation.mock.calls[0]?.[1]
  }

  it('pins the exact version the share link resolves to', async () => {
    expect(await open('1.0.0')).toMatchObject({ artifactVersionId: 'ver-7' })
  })

  it('asks by label when the card names another version than the latest', async () => {
    const terms = await open('0.9.0')
    expect(terms).toMatchObject({ versionRef: '0.9.0' })
    expect(terms).not.toHaveProperty('artifactVersionId')
  })
})
