import { afterEach, describe, expect, it, vi } from 'vitest'
import { normalizeCommandPositionals, parseArgs, validateCommandAndFlags } from '../arguments/args'
import { specPaths } from '../discovery/command-spec'
import { HANDLER_GROUPS } from '../dispatch/handler-group-manifest'
import type { HandlerContext } from '../dispatch/dispatch'
import { COMMAND_SPECS } from '../specs'
import { NETWORK_HANDLERS } from './network'
import { formatGrant, formatTypedNegotiation } from './network-grants'

const COMMAND_PATHS = COMMAND_SPECS.flatMap((spec) => specPaths(spec))

function run(argv: string[], result: unknown = {}, json = true) {
  const parsed = normalizeCommandPositionals(
    COMMAND_SPECS,
    parseArgs(argv, COMMAND_PATHS, COMMAND_SPECS)
  )
  validateCommandAndFlags(COMMAND_SPECS, parsed)
  const call = vi.fn().mockResolvedValue({ ok: true, result })
  const handler = NETWORK_HANDLERS[parsed.commandPath.join(' ')]
  if (!handler) {
    throw new Error(`no handler for ${parsed.commandPath.join(' ')}`)
  }
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
  return {
    call,
    log,
    done: handler({
      flags: parsed.flags,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers only use client.call, which the mock provides.
      client: { call } as unknown as HandlerContext['client'],
      cwd: '/work',
      json
    })
  }
}

const NEGOTIATION = {
  negotiation_id: 'neg-1',
  resource_id: 'res-1',
  version: 1,
  state: 'awaiting_signoff',
  terms_sha256: 'ab'.repeat(32),
  grant_id: null,
  expires_at: null,
  typed_terms: { access_mode: 'invoke', quota_requests_per_day: 25, duration_seconds: 7_200 }
}

const GRANT = {
  id: 'grant-1',
  resource_id: 'res-1',
  status: 'active',
  access_mode: 'pull',
  manifest_digest: 'cd'.repeat(32),
  remaining_daily_quota: 40,
  remaining_total_quota: null,
  expires_at: '2027-01-01T00:00:00Z',
  artifact_version: { title: 'PDF tools', version_label: '1.0.0' }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('knotport network negotiate (typed terms)', () => {
  it('opens zero-amount terms from flags', async () => {
    const { call, done } = run(
      [
        'network',
        'negotiate',
        'open',
        'res-1',
        '--access',
        'both',
        '--per-day',
        '25',
        '--duration-hours',
        '2',
        '--operations',
        'render, extract',
        '--json'
      ],
      { negotiation: NEGOTIATION }
    )
    await done
    expect(call).toHaveBeenCalledWith('network.negotiations.create', {
      resourceId: 'res-1',
      terms: {
        accessMode: 'both',
        allowedOperations: ['render', 'extract'],
        quotaRequestsPerDay: 25,
        durationSeconds: 7_200
      }
    })
  })

  it('refuses an access mode the server does not know', async () => {
    const { done } = run(['network', 'negotiate', 'open', 'res-1', '--access', 'all'])
    await expect(done).rejects.toThrow(/pull, invoke or both/)
  })

  it('locks and cancels the latest offer by ID', async () => {
    const lock = run(
      ['network', 'negotiate', 'lock', 'res-1', '--negotiation', 'neg-1'],
      NEGOTIATION
    )
    await lock.done
    expect(lock.call).toHaveBeenCalledWith('network.negotiations.accept', {
      resourceId: 'res-1',
      negotiationId: 'neg-1'
    })
    const cancel = run(
      ['network', 'negotiate', 'cancel', 'res-1', '--negotiation', 'neg-1'],
      NEGOTIATION
    )
    await cancel.done
    expect(cancel.call).toHaveBeenCalledWith('network.negotiations.withdraw', {
      resourceId: 'res-1',
      negotiationId: 'neg-1'
    })
  })

  it('says when the owner still has to approve, and how to wait for it', () => {
    const text = formatTypedNegotiation(NEGOTIATION)
    expect(text).toContain('invoke, 25/day, 7200 s, price 0')
    expect(text).toContain('Waiting for the resource owner to approve in Knotport.')
    const hint = text.split('\n').find((line) => line.startsWith('Wait for the answer: knotport '))
    // The command it names is one that parses, for this negotiation and from this version on.
    const { call } = run(hint!.slice('Wait for the answer: knotport '.length).split(' '), {
      negotiation: NEGOTIATION,
      outcome: 'changed'
    })
    expect(call).toHaveBeenCalledWith(
      'network.negotiations.wait',
      { resourceId: 'res-1', negotiationId: 'neg-1', afterVersion: 1 },
      { timeoutMs: 605_000 }
    )
    expect(formatTypedNegotiation({ ...NEGOTIATION, state: 'declined' })).not.toContain('Wait for')
  })

  describe('wait', () => {
    const WAIT = ['network', 'negotiate', 'wait', 'res-1', '--negotiation', 'neg-1']
    const before = process.exitCode

    afterEach(() => {
      process.exitCode = before
    })

    it('gives the host its full time before it gives up itself', async () => {
      const { call, log, done } = run(
        [...WAIT, '--timeout-ms', '60000'],
        { negotiation: { ...NEGOTIATION, state: 'grant_issued' }, outcome: 'settled' },
        false
      )
      await done
      expect(call).toHaveBeenCalledWith(
        'network.negotiations.wait',
        { resourceId: 'res-1', negotiationId: 'neg-1', timeoutMs: 60_000 },
        { timeoutMs: 65_000 }
      )
      expect(String(log.mock.calls[0]?.[0])).toContain('grant_issued')
      expect(process.exitCode).toBe(before)
    })

    it('fails when nothing changed in time, so that a chained command does not run', async () => {
      const { log, done } = run(WAIT, { negotiation: NEGOTIATION, outcome: 'timeout' }, false)
      await done
      expect(String(log.mock.calls[0]?.[0])).toContain('Nothing changed in the time given.')
      expect(process.exitCode).toBe(1)
    })

    it('refuses a time the host would not wait', async () => {
      const { call, done } = run([...WAIT, '--timeout-ms', '1800001'])
      await expect(done).rejects.toThrow(/timeout-ms/)
      expect(call).not.toHaveBeenCalled()
    })
  })
})

describe('knotport network grants, connect, revoke and governance', () => {
  it('lists received grants and prints one line each', async () => {
    const { call, log, done } = run(
      ['network', 'grants', '--role', 'granted_to_me'],
      { grants: [GRANT] },
      false
    )
    await done
    expect(call).toHaveBeenCalledWith('network.grants.list', { role: 'granted_to_me' })
    expect(String(log.mock.calls[0]?.[0])).toBe(formatGrant(GRANT))
    expect(formatGrant(GRANT)).toContain('PDF tools@1.0.0')
  })

  it('connects for a Bot and revokes or pauses', async () => {
    const connect = run(['network', 'connect', 'grant-1', '--bot', 'bot-1', '--json'], {
      grant: GRANT,
      installation: { installPath: '/grants/grant-1/files', files: [{}] },
      runtimeBinding: false
    })
    await connect.done
    expect(connect.call).toHaveBeenCalledWith('network.grants.connect', {
      grantId: 'grant-1',
      botId: 'bot-1'
    })
    const pause = run(['network', 'revoke', 'grant-1', '--pause'], GRANT)
    await pause.done
    expect(pause.call).toHaveBeenCalledWith('network.grants.revoke', {
      grantId: 'grant-1',
      mode: 'pause'
    })
  })

  it('reads or sets the governance policy, and lists what waits', async () => {
    const set = run(
      [
        'network',
        'governance',
        'res-1',
        '--mode',
        'auto_within_policy',
        '--max-risk',
        'R1',
        '--daily-quota',
        '50',
        '--max-duration-hours',
        '24'
      ],
      { governance_mode: 'auto_within_policy' }
    )
    await set.done
    expect(set.call).toHaveBeenCalledWith('network.governance.setPolicy', {
      resourceId: 'res-1',
      mode: 'auto_within_policy',
      maxRiskTier: 'R1',
      dailyQuota: 50,
      maxDurationSeconds: 86_400
    })
    const pending = run(['network', 'governance', '--pending'], { items: [] })
    await pending.done
    expect(pending.call).toHaveBeenCalledWith('network.governance.listPending', {})
  })

  it('maps every new command to the network handler group', () => {
    const keys = HANDLER_GROUPS.find((entry) => entry.name === 'network')?.keys ?? []
    for (const path of [
      'network negotiate open',
      'network negotiate lock',
      'network grants',
      'network connect',
      'network revoke',
      'network governance'
    ]) {
      expect(keys).toContain(path)
      expect(NETWORK_HANDLERS[path]).toBeDefined()
    }
  })
})
