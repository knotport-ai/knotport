import { describe, expect, it, vi } from 'vitest'
import { networkPublishFromAgent } from './network-publish-tool'
import { SELLER_UCP_TOOL_DEFINITIONS, SELLER_UCP_TOOL_NAMES } from './seller-ucp-tools'

describe('network_publish Bot Tool', () => {
  it('is listed beside the hosted-listing publish tool', () => {
    expect(SELLER_UCP_TOOL_NAMES).toContain('network_publish')
    expect(SELLER_UCP_TOOL_DEFINITIONS.map((tool) => tool.name)).toContain('network_publish')
  })

  it('publishes through the gated RPC with no title or summary', async () => {
    const invoke = vi.fn().mockResolvedValue({ status: 'dry_run', digest: 'abc' })
    const result = await networkPublishFromAgent(invoke, { path: '/work/tool', dryRun: true })
    expect(invoke).toHaveBeenCalledWith('network.artifacts.publish', {
      path: '/work/tool',
      dryRun: true
    })
    expect(result).toEqual({ ok: true, status: 'dry_run', digest: 'abc' })
  })

  it('reports bad arguments, a blocked preflight and a refused gate as tool errors', async () => {
    const invoke = vi.fn()
    expect(await networkPublishFromAgent(invoke, {})).toMatchObject({
      ok: false,
      code: 'INVALID_ARGUMENTS'
    })
    invoke.mockRejectedValueOnce(new Error('Publishing stopped: the preflight found something'))
    expect(await networkPublishFromAgent(invoke, { path: '/a' })).toMatchObject({
      code: 'PREFLIGHT_BLOCKED'
    })
    invoke.mockRejectedValueOnce(
      new Error('Sharing to Knotport Network is turned off by your team.')
    )
    expect(await networkPublishFromAgent(invoke, { path: '/a' })).toMatchObject({
      code: 'NETWORK_PUBLISH_ERROR',
      message: expect.stringContaining('turned off by your team')
    })
  })
})
