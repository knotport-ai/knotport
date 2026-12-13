import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { normalizeCommandPositionals, parseArgs, validateCommandAndFlags } from '../arguments/args'
import { specPaths } from '../discovery/command-spec'
import { COMMAND_SPECS } from '../specs'
import type { HandlerContext } from '../dispatch/dispatch'
import { NETWORK_HANDLERS } from './network'

const COMMAND_PATHS = COMMAND_SPECS.flatMap((spec) => specPaths(spec))

function parseNetworkCommand(argv: string[]): Map<string, string | boolean> {
  const parsed = normalizeCommandPositionals(
    COMMAND_SPECS,
    parseArgs(argv, COMMAND_PATHS, COMMAND_SPECS)
  )
  validateCommandAndFlags(COMMAND_SPECS, parsed)
  return parsed.flags
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('knotport network CLI', () => {
  it('publishes a file via ucp.resources.publish and prints canonical URLs in JSON mode', async () => {
    const call = vi.fn().mockResolvedValue({
      ok: true,
      result: {
        resource: {
          resource_id: 'res_cli_01',
          owner_kind: 'account',
          owner_account_id: 'acct_shu',
          resource_slug: 'ceramic-store',
          resource_kind: 'service',
          title: 'Ceramic Store',
          visibility_tier: 'public_discoverable',
          transact_tier: 'authenticated_knotport',
          settlement_policy: 'owner_approval',
          currency: 'USD',
          canonical_uri: 'knotport://shu/ceramic-store',
          https_url: 'https://knotport.com/@shu/ceramic-store',
          ucp_profile_url: 'https://knotport.com/@shu/ceramic-store/.well-known/ucp'
        },
        binding: {
          resourceId: 'res_cli_01',
          localPathOrDsn: '/work/ceramic-store.sqlite',
          schemaAdapter: 'canonical_store_sqlite',
          readOnlyCacheEnabled: false
        }
      }
    })
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined)

    const flags = parseNetworkCommand([
      'network',
      'publish',
      '--path',
      './ceramic-store.sqlite',
      '--title',
      'Ceramic Store',
      '--visibility',
      'public_discoverable',
      '--kind',
      'store_db',
      '--settlement',
      'owner_approval',
      '--json'
    ])

    await NETWORK_HANDLERS['network publish']!({
      flags,
      client: { call } as unknown as HandlerContext['client'],
      cwd: '/work',
      json: true
    })

    expect(call).toHaveBeenCalledWith(
      'ucp.resources.publish',
      expect.objectContaining({
        client_operation_id: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
        ),
        owner_kind: 'account',
        resource_slug: 'ceramic-store',
        resource_kind: 'service',
        title: 'Ceramic Store',
        visibility_tier: 'public_discoverable',
        settlement_policy: 'owner_approval',
        localPathOrDsn: '/work/ceramic-store.sqlite',
        metadata: expect.objectContaining({
          publishCategory: 'service',
          serviceType: 'store'
        })
      })
    )

    const output = JSON.parse(String(logSpy.mock.calls[0]?.[0]))
    expect(output.result.canonicalUri).toBe('knotport://shu/ceramic-store')
    expect(output.result.httpsUrl).toBe('https://knotport.com/@shu/ceramic-store')
  })

  it('lists and unpublishes resources via ucp.resources.list and ucp.resources.archive', async () => {
    const call = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        result: [
          {
            resource_id: 'res_cli_01',
            title: 'Ceramic Store',
            resource_slug: 'ceramic-store',
            resource_kind: 'database',
            visibility_tier: 'public_discoverable',
            canonical_uri: 'knotport://shu/ceramic-store'
          }
        ]
      })
      .mockResolvedValueOnce({
        ok: true,
        result: {
          resource_id: 'res_cli_01',
          title: 'Ceramic Store',
          status: 'archived'
        }
      })
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined)

    await NETWORK_HANDLERS['network list']!({
      flags: parseNetworkCommand(['network', 'list']),
      client: { call } as unknown as HandlerContext['client'],
      cwd: '/work',
      json: false
    })
    expect(call).toHaveBeenNthCalledWith(1, 'ucp.resources.list')
    expect(String(logSpy.mock.calls[0]?.[0])).toContain('knotport://shu/ceramic-store')

    await NETWORK_HANDLERS['network unpublish']!({
      flags: parseNetworkCommand(['network', 'unpublish', 'res_cli_01']),
      client: { call } as unknown as HandlerContext['client'],
      cwd: '/work',
      json: false
    })
    expect(call).toHaveBeenNthCalledWith(2, 'ucp.resources.archive', { resourceId: 'res_cli_01' })
    expect(String(logSpy.mock.calls[1]?.[0])).toContain('Unpublished "Ceramic Store"')
  })

  it('publishes inline --content markdown by writing a local artifact file and accepting --type/--description/--visibility aliases', async () => {
    const workDir = await mkdtemp(join(tmpdir(), 'knotport-net-publish-'))
    try {
      const call = vi.fn().mockResolvedValue({
        ok: true,
        result: {
          resource: {
            resource_id: 'res_kordi_01',
            owner_kind: 'account',
            owner_account_id: 'acct_shu',
            resource_slug: 'kordi-ai-overview',
            resource_kind: 'document_collection',
            title: 'kordi.ai Overview',
            visibility_tier: 'contacts',
            transact_tier: 'authenticated_knotport',
            settlement_policy: 'owner_approval',
            currency: 'USD',
            canonical_uri: 'knotport://shu/kordi-ai-overview',
            https_url: 'https://knotport.com/@shu/kordi-ai-overview'
          },
          binding: null
        }
      })
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined)

      const flags = parseNetworkCommand([
        'network',
        'publish',
        '--title',
        'kordi.ai Overview',
        '--description',
        'Overview of kordi.ai architecture and features',
        '--content',
        '# kordi.ai\n\nAgentic workspace overview.',
        '--type',
        'document',
        '--visibility',
        'friends'
      ])

      await NETWORK_HANDLERS['network publish']!({
        flags,
        client: { call } as unknown as HandlerContext['client'],
        cwd: workDir,
        json: false
      })

      const expectedArtifact = join(workDir, 'network-artifacts', 'kordi-ai-overview.md')
      expect(await readFile(expectedArtifact, 'utf8')).toBe(
        '# kordi.ai\n\nAgentic workspace overview.'
      )
      expect(call).toHaveBeenCalledWith(
        'ucp.resources.publish',
        expect.objectContaining({
          resource_slug: 'kordi-ai-overview',
          resource_kind: 'document_collection',
          title: 'kordi.ai Overview',
          summary: 'Overview of kordi.ai architecture and features',
          visibility_tier: 'contacts',
          localPathOrDsn: expectedArtifact
        })
      )
      const printed = String(logSpy.mock.calls[0]?.[0])
      expect(printed).toContain('Published "kordi.ai Overview" (res_kordi_01)')
      expect(printed).toContain('Knotport URI: knotport://shu/kordi-ai-overview')
      expect(printed).toContain(expectedArtifact)
    } finally {
      await rm(workDir, { recursive: true, force: true })
    }
  })

  it('supports --file and --content-file on publish and blocks confined non-owner sessions', async () => {
    const workDir = await mkdtemp(join(tmpdir(), 'knotport-net-file-'))
    try {
      const mdFile = join(workDir, 'kordi.md')
      await writeFile(mdFile, '# kordi.ai\n\nDetailed documentation.', 'utf8')
      const call = vi.fn().mockResolvedValue({
        ok: true,
        result: {
          resource: {
            resource_id: 'res_doc_02',
            owner_kind: 'account',
            owner_account_id: 'acct_shu',
            resource_slug: 'kordi',
            resource_kind: 'document_collection',
            title: 'Kordi',
            visibility_tier: 'public_discoverable',
            transact_tier: 'authenticated_knotport',
            settlement_policy: 'owner_approval',
            currency: 'USD',
            canonical_uri: 'knotport://shu/kordi'
          },
          binding: null
        }
      })
      vi.spyOn(console, 'log').mockImplementation(() => undefined)

      await NETWORK_HANDLERS['network publish']!({
        flags: parseNetworkCommand(['network', 'publish', '--file', './kordi.md']),
        client: { call } as unknown as HandlerContext['client'],
        cwd: workDir,
        json: false
      })
      expect(call).toHaveBeenCalledWith(
        'ucp.resources.publish',
        expect.objectContaining({
          resource_slug: 'kordi',
          resource_kind: 'document_collection',
          visibility_tier: 'public_discoverable',
          localPathOrDsn: mdFile
        })
      )

      vi.stubEnv('KNOTPORT_AGENT_SESSION_ID', 'bot-group-member-123-confined-abcdef012345')
      await expect(
        NETWORK_HANDLERS['network publish']!({
          flags: parseNetworkCommand([
            'network',
            'publish',
            '--title',
            'Blocked',
            '--content',
            'x'
          ]),
          client: { call } as unknown as HandlerContext['client'],
          cwd: workDir,
          json: false
        })
      ).rejects.toThrow(/confined non-owner/i)
      vi.unstubAllEnvs()
    } finally {
      await rm(workDir, { recursive: true, force: true })
    }
  })

  it('searches, discovers, and inspects resources by id or knotport:// URI', async () => {
    const call = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        result: [
          {
            resource_id: 'res_kordi_01',
            canonical_uri: 'knotport://shu/kordi-ai',
            https_url: 'https://knotport.com/@shu/kordi-ai',
            ucp_profile_url: 'https://knotport.com/@shu/kordi-ai/.well-known/ucp',
            owner_display_name: 'SamYork',
            resource_kind: 'document_collection',
            title: 'kordi.ai Overview',
            summary: 'Product documentation'
          }
        ]
      })
      .mockResolvedValueOnce({
        ok: true,
        result: {
          resource: {
            resource_id: 'res_kordi_01',
            owner_kind: 'account',
            owner_account_id: 'acct_shu',
            resource_slug: 'kordi-ai',
            resource_kind: 'document_collection',
            title: 'kordi.ai Overview',
            summary: 'Product documentation',
            tags: ['kordi', 'docs'],
            visibility_tier: 'public_discoverable',
            transact_tier: 'authenticated_knotport',
            settlement_policy: 'owner_approval',
            currency: 'USD'
          },
          canonical_uri: 'knotport://shu/kordi-ai',
          https_url: 'https://knotport.com/@shu/kordi-ai',
          ucp_profile_url: 'https://knotport.com/@shu/kordi-ai/.well-known/ucp',
          host_online: true
        }
      })
      .mockResolvedValueOnce({
        ok: true,
        result: {
          resource_id: 'res_kordi_01',
          owner_kind: 'account',
          owner_account_id: 'acct_shu',
          resource_slug: 'kordi-ai',
          resource_kind: 'document_collection',
          title: 'kordi.ai Overview',
          summary: 'Product documentation',
          tags: ['kordi'],
          visibility_tier: 'public_discoverable',
          transact_tier: 'authenticated_knotport',
          settlement_policy: 'owner_approval',
          currency: 'USD',
          canonical_uri: 'knotport://shu/kordi-ai'
        }
      })
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined)

    await NETWORK_HANDLERS['network search']!({
      flags: parseNetworkCommand([
        'network',
        'search',
        'kordi.ai',
        '--type',
        'document',
        '--scope',
        'all',
        '--limit',
        '5'
      ]),
      client: { call } as unknown as HandlerContext['client'],
      cwd: '/work',
      json: false
    })
    expect(call).toHaveBeenNthCalledWith(1, 'ucp.resources.discover', {
      q: 'kordi.ai',
      kind: 'document_collection',
      scope: 'all',
      limit: 5
    })
    expect(String(logSpy.mock.calls[0]?.[0])).toContain('knotport://shu/kordi-ai')

    await NETWORK_HANDLERS['network inspect']!({
      flags: parseNetworkCommand(['network', 'inspect', 'knotport://shu/kordi-ai']),
      client: { call } as unknown as HandlerContext['client'],
      cwd: '/work',
      json: false
    })
    expect(call).toHaveBeenNthCalledWith(2, 'ucp.resources.resolve', {
      uri: 'knotport://shu/kordi-ai'
    })
    expect(String(logSpy.mock.calls[1]?.[0])).toContain('Host online:  yes')

    await NETWORK_HANDLERS['network inspect']!({
      flags: parseNetworkCommand(['network', 'inspect', 'res_kordi_01']),
      client: { call } as unknown as HandlerContext['client'],
      cwd: '/work',
      json: false
    })
    expect(call).toHaveBeenNthCalledWith(3, 'ucp.resources.get', { resourceId: 'res_kordi_01' })
    expect(String(logSpy.mock.calls[2]?.[0])).toContain('kordi.ai Overview (res_kordi_01)')
  })

  it('supports --domain on publish, verify-domain, and analytics summary on inspect', async () => {
    const call = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        result: {
          resource: {
            resource_id: 'res_dom_01',
            owner_kind: 'account',
            owner_account_id: 'acct_shu',
            resource_slug: 'espresso-bar',
            resource_kind: 'website',
            title: 'Espresso Bar',
            summary: '',
            tags: [],
            visibility_tier: 'public_discoverable',
            transact_tier: 'verified_ucp_platform',
            settlement_policy: 'owner_approval',
            currency: 'USD',
            canonical_uri: 'knotport://shu/espresso-bar',
            https_url: 'https://knotport.com/@shu/espresso-bar',
            custom_domain: 'coffee.myshop.com',
            custom_domain_status: 'pending',
            custom_domain_verification_token: 'knotport-verify=xyz123',
            dns_target: 'network.knotport.ai'
          },
          binding: null
        }
      })
      .mockResolvedValueOnce({
        ok: true,
        result: {
          resource_id: 'res_dom_01',
          custom_domain: 'coffee.myshop.com',
          custom_domain_status: 'verified',
          custom_domain_verified_at: '2026-12-09T11:00:00Z',
          verified: true,
          txt_verified: true,
          cname_verified: true,
          dns_target: 'network.knotport.ai',
          verification_token: 'knotport-verify=xyz123',
          txt_record_host: '_knotport.coffee.myshop.com',
          message: 'DNS verified for coffee.myshop.com.'
        }
      })
      .mockResolvedValueOnce({
        ok: true,
        result: {
          resource_id: 'res_dom_01',
          owner_kind: 'account',
          owner_account_id: 'acct_shu',
          resource_slug: 'espresso-bar',
          resource_kind: 'website',
          title: 'Espresso Bar',
          summary: '',
          tags: [],
          visibility_tier: 'public_discoverable',
          transact_tier: 'verified_ucp_platform',
          settlement_policy: 'owner_approval',
          currency: 'USD',
          canonical_uri: 'knotport://shu/espresso-bar',
          custom_domain: 'coffee.myshop.com',
          custom_domain_status: 'verified'
        }
      })
      .mockResolvedValueOnce({
        ok: true,
        result: {
          resource_id: 'res_dom_01',
          days: 7,
          summary: {
            total_views: 15,
            unique_visitors: 8,
            search_appearances: 40,
            domain_hits: 5,
            agent_calls: 2,
            human_views: 10,
            bot_views: 5,
            anonymous_views: 0,
            last_24h_views: 4
          },
          daily: [],
          recent_events: []
        }
      })
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined)

    await NETWORK_HANDLERS['network publish']!({
      flags: parseNetworkCommand([
        'network',
        'publish',
        '--title',
        'Espresso Bar',
        '--type',
        'website',
        '--domain',
        'https://Coffee.MyShop.com/'
      ]),
      client: { call } as unknown as HandlerContext['client'],
      cwd: '/work',
      json: false
    })
    expect(call).toHaveBeenNthCalledWith(
      1,
      'ucp.resources.publish',
      expect.objectContaining({
        custom_domain: 'coffee.myshop.com'
      })
    )
    expect(String(logSpy.mock.calls[0]?.[0])).toContain(
      'Custom domain: coffee.myshop.com (pending)'
    )
    expect(String(logSpy.mock.calls[0]?.[0])).toContain('network.knotport.ai')

    await NETWORK_HANDLERS['network verify-domain']!({
      flags: parseNetworkCommand(['network', 'verify-domain', 'res_dom_01']),
      client: { call } as unknown as HandlerContext['client'],
      cwd: '/work',
      json: false
    })
    expect(call).toHaveBeenNthCalledWith(2, 'ucp.resources.verifyDomain', {
      resourceId: 'res_dom_01'
    })
    expect(String(logSpy.mock.calls[1]?.[0])).toContain('Verified: yes')

    await NETWORK_HANDLERS['network inspect']!({
      flags: parseNetworkCommand(['network', 'inspect', 'res_dom_01']),
      client: { call } as unknown as HandlerContext['client'],
      cwd: '/work',
      json: false
    })
    expect(call).toHaveBeenNthCalledWith(4, 'ucp.resources.analytics', {
      resourceId: 'res_dom_01',
      days: 7
    })
    expect(String(logSpy.mock.calls[2]?.[0])).toContain(
      'Custom domain: coffee.myshop.com (verified)'
    )
    expect(String(logSpy.mock.calls[2]?.[0])).toContain('15 views')
  })

  it('supports --category, --type, and --interfaces flags and maps legacy aliases without emitting database', async () => {
    const call = vi
      .fn()
      .mockImplementation(async (_method: string, payload: Record<string, unknown>) => ({
        ok: true,
        result: {
          resource: {
            resource_id: 'res_tax_01',
            owner_kind: 'account',
            owner_account_id: 'acct_shu',
            resource_slug: String(payload.resource_slug),
            resource_kind: payload.resource_kind,
            title: String(payload.title),
            summary: '',
            tags: payload.tags ?? [],
            metadata: payload.metadata,
            visibility_tier: payload.visibility_tier,
            transact_tier: 'authenticated_knotport',
            settlement_policy: 'owner_approval',
            currency: 'USD',
            canonical_uri: `knotport://shu/${String(payload.resource_slug)}`
          },
          binding: null
        }
      }))
    vi.spyOn(console, 'log').mockImplementation(() => undefined)

    // Explicit --category service --type skill_mcp --interfaces skill,mcp,web
    await NETWORK_HANDLERS['network publish']!({
      flags: parseNetworkCommand([
        'network',
        'publish',
        '--title',
        'Release Helper',
        '--category',
        'service',
        '--type',
        'skill_mcp',
        '--interfaces',
        'skill,mcp,web',
        '--visibility',
        'public'
      ]),
      client: { call } as unknown as HandlerContext['client'],
      cwd: '/work',
      json: true
    })
    expect(call).toHaveBeenNthCalledWith(
      1,
      'ucp.resources.publish',
      expect.objectContaining({
        resource_kind: 'bot_capability',
        category: 'service',
        metadata: expect.objectContaining({
          publishCategory: 'service',
          serviceType: 'skill_mcp',
          deliveryInterfaces: ['skill', 'mcp', 'web']
        }),
        capabilities: ['com.knotport.skill', 'com.knotport.mcp']
      })
    )

    // Legacy --type database maps cleanly to service/skill_mcp with MCP enabled (never emits wire `database`).
    await NETWORK_HANDLERS['network publish']!({
      flags: parseNetworkCommand([
        'network',
        'publish',
        '--title',
        'Legacy Data Service',
        '--type',
        'database'
      ]),
      client: { call } as unknown as HandlerContext['client'],
      cwd: '/work',
      json: true
    })
    expect(call).toHaveBeenNthCalledWith(
      2,
      'ucp.resources.publish',
      expect.objectContaining({
        resource_kind: 'bot_capability',
        metadata: expect.objectContaining({
          publishCategory: 'service',
          serviceType: 'skill_mcp',
          deliveryInterfaces: ['mcp', 'ucp']
        }),
        capabilities: ['com.knotport.mcp', 'dev.ucp.shopping.checkout', 'dev.ucp.shopping.order']
      })
    )

    // Content publish rejects --interfaces.
    await expect(
      NETWORK_HANDLERS['network publish']!({
        flags: parseNetworkCommand([
          'network',
          'publish',
          '--title',
          'Handbook',
          '--category',
          'content',
          '--type',
          'docs',
          '--interfaces',
          'mcp'
        ]),
        client: { call } as unknown as HandlerContext['client'],
        cwd: '/work',
        json: true
      })
    ).rejects.toThrow(/--interfaces is only supported for service/i)

    // Mismatched --category and --type rejects clearly.
    await expect(
      NETWORK_HANDLERS['network publish']!({
        flags: parseNetworkCommand([
          'network',
          'publish',
          '--title',
          'Mismatch',
          '--category',
          'content',
          '--type',
          'store'
        ]),
        client: { call } as unknown as HandlerContext['client'],
        cwd: '/work',
        json: true
      })
    ).rejects.toThrow(/belongs to category "service"/i)
  })
})
