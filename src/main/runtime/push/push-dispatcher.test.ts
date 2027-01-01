import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MobilePushRegistration } from '../../../shared/notifications/mobile-push-contract'
import { PushDispatcher } from './push-dispatcher'
import type { PushGatewayClient, PushSendNotification, PushSendResult } from './push-gateway-client'

describe('PushDispatcher', () => {
  const NOW = Date.UTC(2026, 0, 1)
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('pushes each phone token once, through its newest registration', () => {
    const later = NOW + 60_000
    const registration = (
      registrationId: string,
      tokenDigest: string | undefined,
      expiresAt: number,
      onlyWhenDesktopAway = false
    ): MobilePushRegistration => ({
      registrationId,
      filter: { onlyWhenDesktopAway },
      expiresAt,
      ...(tokenDigest ? { tokenDigest } : {})
    })
    const devices = [
      { deviceId: 'phone-lan', pushRegistration: registration('lan', 'phone', later) },
      {
        deviceId: 'phone-tailscale',
        pushRegistration: registration('tailscale', 'phone', later + 1)
      },
      { deviceId: 'tablet', pushRegistration: registration('tablet', 'tablet', later) },
      { deviceId: 'legacy-1', pushRegistration: registration('legacy-1', undefined, later) },
      { deviceId: 'legacy-2', pushRegistration: registration('legacy-2', undefined, later) },
      // The phone's newest filter turned off pushes while the desktop is in use.
      { deviceId: 'watch-old', pushRegistration: registration('watch-old', 'watch', later) },
      {
        deviceId: 'watch-new',
        pushRegistration: registration('watch-new', 'watch', later + 1, true)
      }
    ]
    const sent: string[] = []
    const client: Pick<PushGatewayClient, 'send'> = {
      send: async ({ registrationIds }) => {
        sent.push(...registrationIds)
        return {
          ok: true,
          results: registrationIds.map((registrationId) => ({ registrationId, status: 'queued' }))
        }
      }
    }
    const dispatcher = new PushDispatcher({
      client,
      registry: { listDevices: () => devices, setPushRegistration: () => true }
    })
    dispatcher.start()
    const notification = { notificationSeq: 1, notificationEpoch: 'epoch' }

    dispatcher.enqueue({
      type: 'notification',
      source: 'agent-task-complete',
      title: 'Done',
      body: 'Agent finished',
      emittedAt: NOW,
      desktopAway: false,
      ...notification
    })
    expect(sent.sort()).toEqual(['legacy-1', 'legacy-2', 'tablet', 'tailscale'])

    sent.length = 0
    dispatcher.enqueue({ type: 'dismiss', notificationId: 'n', ...notification })
    expect(sent.sort()).toEqual(['legacy-1', 'legacy-2', 'tablet', 'tailscale', 'watch-new'])
  })

  it('strips repo/branch names, agent output, and worktree paths in redacted delivery mode', () => {
    const sent: PushSendNotification[] = []
    const client: Pick<PushGatewayClient, 'send'> = {
      send: async ({ registrationIds, notification }) => {
        sent.push(notification)
        return {
          ok: true,
          results: registrationIds.map((registrationId) => ({ registrationId, status: 'queued' }))
        }
      }
    }
    const devices = [
      {
        deviceId: 'phone-1',
        pushRegistration: {
          registrationId: 'reg-1',
          filter: { onlyWhenDesktopAway: false },
          expiresAt: NOW + 60_000
        }
      }
    ]
    const dispatcher = new PushDispatcher({
      client,
      registry: { listDevices: () => devices, setPushRegistration: () => true },
      deliveryMode: 'redacted'
    })
    dispatcher.start()
    const notificationId = 'agent:repo-1%3A%3A%2FUsers%2Falice%2Fsecret-repo:pane-1:1767225600000'
    dispatcher.enqueue({
      type: 'notification',
      source: 'agent-task-complete',
      title: 'secret-repo / feat-billing',
      body: 'Updated src/billing/invoice.ts and ran pnpm test',
      worktreeId: 'repo-1::/Users/alice/secret-repo',
      paneKey: 'pane-1',
      executionHost: 'runtime:env-1',
      notificationId,
      emittedAt: NOW,
      desktopAway: true,
      notificationSeq: 1,
      notificationEpoch: 'epoch'
    })

    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      title: 'Knotport',
      body: 'An agent finished. Open Knotport to view.'
    })
    expect(sent[0]).not.toHaveProperty('worktreeId')
    expect(sent[0]).not.toHaveProperty('paneKey')
    expect(sent[0]).not.toHaveProperty('executionHost')
    expect(JSON.stringify(sent[0])).not.toContain('secret-repo')
    expect(JSON.stringify(sent[0])).not.toContain('pane-1')

    // A dismiss push must carry the same opaque id so the phone clears the alert it matches.
    dispatcher.enqueue({
      type: 'dismiss',
      notificationId,
      notificationSeq: 2,
      notificationEpoch: 'epoch'
    })
    expect(sent).toHaveLength(2)
    expect(sent[0].notificationId).toBeDefined()
    expect(sent[1].notificationId).toBe(sent[0].notificationId)
    expect(JSON.stringify(sent[1])).not.toContain('secret-repo')
  })

  describe('says what became of a push', () => {
    type Answer = Awaited<ReturnType<PushGatewayClient['send']>>
    const took = (...statuses: PushSendResult['status'][]): Answer => ({
      ok: true,
      results: statuses.map((status, index) => ({ registrationId: `reg-${index}`, status }))
    })
    const unreachable: Answer = { ok: false, reason: 'unreachable' }

    /** One push to `phones` phones, whose gateway answers each send in turn. */
    async function push(answers: (Answer | Error)[], phones = 1, over = {}) {
      const asked: string[][] = []
      const send = vi.fn(async ({ registrationIds }: { registrationIds: readonly string[] }) => {
        asked.push([...registrationIds])
        const answer = answers.shift()
        if (!answer || answer instanceof Error) {
          throw answer ?? new Error('Asked once too often')
        }
        return answer
      })
      const devices = Array.from({ length: phones }, (_, index) => ({
        deviceId: `phone-${index}`,
        pushRegistration: {
          registrationId: `reg-${index}`,
          tokenDigest: `token-${index}`,
          filter: { onlyWhenDesktopAway: false, onlyWhenAgentNeedsInput: index === 1 },
          expiresAt: NOW + 60_000
        }
      }))
      const dispatcher = new PushDispatcher({
        client: { send },
        registry: { listDevices: () => devices, setPushRegistration: () => true },
        scheduleRetry: (run) => run(),
        ...over
      })
      dispatcher.start()
      const took = new Map<string, number>()
      /** The same news once more, a second later unless told otherwise. */
      const again = (after = 1_000) => {
        vi.setSystemTime(Date.now() + after)
        return dispatcher.enqueue(
          {
            type: 'notification',
            source: 'agent-task-complete',
            title: 'Done',
            body: '',
            emittedAt: Date.now(),
            attentionKey: 'turn',
            notificationSeq: 1,
            notificationEpoch: 'epoch'
          },
          took
        )
      }
      const outcome = await again(0)
      return { outcome, sends: send.mock.calls.length, dispatcher, again, asked, devices }
    }

    it.each([
      ['a phone it was queued for', [took('queued')], 'sent', 1],
      ['a phone that is gone', [took('dead')], 'none', 1],
      ['a phone it had no room for', [took('rate_limited')], 'failed', 1],
      ['a phone it could not serve', [took('error')], 'failed', 1],
      ['a gateway out of reach, twice', [unreachable, unreachable], 'failed', 2],
      ['a gateway that came back', [unreachable, took('queued')], 'sent', 2],
      ['a gateway that refused it', [{ ok: false, reason: 'rejected' } as const], 'failed', 1],
      ['a send that broke', [new Error('No network')], 'failed', 1]
    ])('to %s', async (_, answers, outcome, sends) => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      expect(await push(answers)).toMatchObject({ outcome, sends })
    })

    // The second of them hears only from agents that need an answer.
    const both = (...[one, two]: PushSendResult['status'][]): Answer => ({
      ok: true,
      results: [
        { registrationId: 'reg-0', status: one! },
        { registrationId: 'reg-2', status: two! }
      ]
    })

    it.each<[PushSendResult['status'], PushSendResult['status'], string]>([
      ['queued', 'queued', 'sent'],
      ['queued', 'dead', 'sent'],
      ['dead', 'dead', 'none'],
      ['queued', 'rate_limited', 'failed'],
      ['error', 'queued', 'failed'],
      ['dead', 'error', 'failed']
    ])('to several phones by the one that is worst off: %s, %s', async (one, two, outcome) => {
      expect(await push([both(one, two)], 3)).toMatchObject({ outcome, sends: 1 })
    })

    it('to a phone the gateway said nothing of as failed', async () => {
      expect(await push([took('queued')], 3)).toMatchObject({ outcome: 'failed' })
    })

    it('tries again only the phone that does not have it, within the cooldown as well', async () => {
      const { again, asked } = await push(
        [both('queued', 'rate_limited'), took(), both('dead', 'queued')],
        3
      )
      expect(await again()).toBe('failed')
      expect(await again()).toBe('sent')
      expect(asked).toEqual([['reg-0', 'reg-2'], ['reg-2'], ['reg-2']])
      // Once they all have it, there is nothing left to send.
      expect(await again(10_000)).toBe('sent')
      expect(asked).toHaveLength(3)
    })

    it.each<[string, Answer | Error]>([
      ['could not serve it', took('error')],
      ['refused it', { ok: false, reason: 'rejected' }],
      ['broke off', new Error('No network')]
    ])('may be tried again at once after a gateway that %s', async (_, answer) => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const { outcome, again } = await push([answer, took('queued')])
      expect([outcome, await again()]).toEqual(['failed', 'sent'])
    })

    it('keeps back one that is on its way already, and says what becomes of that', async () => {
      const answers = [Promise.withResolvers<Answer>(), Promise.withResolvers<Answer>()]
      let sends = 0
      const registration = {
        registrationId: 'reg-0',
        tokenDigest: 'token-0',
        filter: { onlyWhenDesktopAway: false },
        expiresAt: NOW + 60_000
      }
      const dispatcher = new PushDispatcher({
        client: { send: () => answers[sends++]!.promise },
        registry: {
          listDevices: () => [{ deviceId: 'phone', pushRegistration: registration }],
          setPushRegistration: () => true
        }
      })
      dispatcher.start()
      const news = {
        type: 'notification',
        source: 'plugin',
        title: 'News',
        body: '',
        emittedAt: NOW,
        attentionKey: 'news',
        notificationSeq: 1,
        notificationEpoch: 'epoch'
      } as const
      for (const [index, [status, outcome]] of (
        [
          ['error', 'failed'],
          ['queued', 'sent']
        ] as const
      ).entries()) {
        const same = [dispatcher.enqueue(news), dispatcher.enqueue(news)]
        expect(sends).toBe(index + 1)
        answers[index]!.resolve(took(status))
        expect(await Promise.all(same)).toEqual([outcome, outcome])
      }
      // A phone that was told keeps still, and its owner was told: not that nobody wanted it.
      expect(await dispatcher.enqueue(news)).toBe('sent')
      expect(sends).toBe(2)
    })

    it('to a phone that registered anew meanwhile as failed, and then under that', async () => {
      const anew = { registrationId: 'reg-new', tokenDigest: 'token-new' }
      let registerAnew = (): void => undefined
      const { outcome, asked, again } = await push(
        [
          { ok: false, reason: 'unreachable' },
          { ok: true, results: [{ registrationId: 'reg-new', status: 'queued' }] }
        ],
        1,
        {
          scheduleRetry: (run: () => void) => {
            registerAnew()
            run()
          },
          get registry() {
            const pushRegistration = {
              registrationId: 'reg-0',
              tokenDigest: 'token-0',
              filter: { onlyWhenDesktopAway: false },
              expiresAt: NOW + 60_000
            }
            const device = { deviceId: 'phone-0', pushRegistration }
            registerAnew = () => {
              device.pushRegistration = { ...pushRegistration, ...anew }
            }
            return { listDevices: () => [device], setPushRegistration: () => true }
          }
        }
      )
      expect([outcome, asked]).toEqual(['failed', [['reg-0']]])
      expect(await again()).toBe('sent')
      expect(asked).toEqual([['reg-0'], ['reg-new']])
    })

    it('to nobody, and once it was stopped', async () => {
      expect(await push([], 0)).toMatchObject({ outcome: 'none', sends: 0 })
      expect(await push([], 1, { deliveryMode: 'disabled' })).toMatchObject({ outcome: 'none' })
      const { dispatcher } = await push([took('queued')])
      dispatcher.stop()
      const event = { type: 'dismiss', notificationId: 'turn' } as const
      expect(await dispatcher.enqueue(event)).toBe('failed')
    })
  })
})
