import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { PhoneWriteApproval } from './phone-write-approval-operations'
import type { PhoneWriteApprovals } from './use-phone-write-approvals'

vi.mock('../../i18n/use-mobile-translation', () => {
  const t = (_key: string, fallback: string, values?: Record<string, unknown>) =>
    Object.entries(values ?? {}).reduce(
      (line, [name, value]) => line.replaceAll(`{{${name}}}`, String(value)),
      fallback
    )
  return { useMobileTranslation: () => t }
})

const operations = vi.hoisted(() => ({
  read: vi.fn(),
  answer: vi.fn()
}))
vi.mock('./phone-write-approval-operations', () => ({
  readPhoneWriteApprovals: operations.read,
  answerPhoneWriteApproval: operations.answer
}))

const { usePhoneWriteApprovals } = await import('./use-phone-write-approvals')

const write = (id: string, needsYouBotId: string): PhoneWriteApproval => ({
  id,
  needsYouBotId,
  summary: 'Send an email "Plan" to sam@example.com',
  createdAt: 5,
  payload: {},
  requesterLabel: 'Claude Code'
})

let mounted: ReactTestRenderer | null = null
afterEach(() => {
  act(() => mounted?.unmount())
  mounted = null
  vi.clearAllMocks()
})

async function open(showToast: (message: string) => void): Promise<() => PhoneWriteApprovals> {
  let latest: PhoneWriteApprovals | null = null
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked operations never read it.
  const client = {} as RpcClient
  function Probe() {
    latest = usePhoneWriteApprovals({ client, botId: 'super', visible: true, reads: 0, showToast })
    return null
  }
  await act(async () => {
    mounted = create(createElement(Probe))
  })
  return () => {
    if (!latest) {
      throw new Error('Not rendered')
    }
    return latest
  }
}

describe('usePhoneWriteApprovals', () => {
  it("lists only the writes this bot's Needs you carries and drops one the host settled", async () => {
    operations.read.mockResolvedValue([write('a', 'super'), write('b', 'other')])
    operations.answer.mockResolvedValue({ status: 'executed' })
    const showToast = vi.fn()
    const approvals = await open(showToast)
    const [only] = approvals().requests
    expect(approvals().requests.map((request) => request.id)).toEqual(['a'])
    await act(async () => {
      expect(await approvals().decide(only!, true)).toBe(true)
    })
    expect(operations.answer).toHaveBeenCalledWith(expect.anything(), only, true)
    expect(showToast).toHaveBeenCalledWith('Approved and done', 2400)
    expect(approvals().requests).toEqual([])
  })

  it('keeps the row when the host could not be reached, and says why an approved write failed', async () => {
    operations.read.mockResolvedValue([write('a', 'super')])
    operations.answer.mockResolvedValueOnce(null)
    const showToast = vi.fn()
    const approvals = await open(showToast)
    await act(async () => {
      expect(await approvals().decide(approvals().requests[0]!, true)).toBe(false)
    })
    expect(approvals().requests).toHaveLength(1)
    operations.answer.mockResolvedValueOnce({ status: 'failed', error: 'Mail refused' })
    await act(async () => {
      await approvals().decide(approvals().requests[0]!, true)
    })
    expect(showToast).toHaveBeenLastCalledWith('Approved, but it failed: Mail refused', 2400)
    expect(approvals().requests).toEqual([])
  })
})
