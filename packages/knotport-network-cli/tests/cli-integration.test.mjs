import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { after, before, describe, it } from 'node:test'
import { createDefaultContext, runCli, runMcpCommand } from '../dist/index.js'

function createMockServer() {
  let pollCount = 0
  let attested = false
  let revokedTokenIds = []
  let unpublishedResourceIds = []
  let uploadedSnapshots = []
  let reports = []

  const issuedToken = 'knp_live_mockPatTokenForIntegrationTests123456'
  const resourceId = '11111111-2222-3333-4444-555555555555'

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const chunks = []
    for await (const chunk of req) {
      chunks.push(chunk)
    }
    const rawBody = Buffer.concat(chunks)
    const jsonBody = () => {
      try {
        return rawBody.length ? JSON.parse(rawBody.toString('utf8')) : {}
      } catch {
        return {}
      }
    }

    const send = (status, body) => {
      res.statusCode = status
      res.setHeader('Content-Type', 'application/json')
      res.end(body === undefined ? '' : JSON.stringify(body))
    }

    // Device Flow start
    if (req.method === 'POST' && url.pathname === '/v1/auth/device/code') {
      pollCount = 0
      return send(200, {
        device_code: 'dev_code_abc123',
        user_code: 'WXYZ-2345',
        verification_uri: 'https://knotport.com/sign-in/device',
        verification_uri_complete: 'https://knotport.com/sign-in/device?user_code=WXYZ-2345',
        expires_in: 600,
        interval: 1,
        scope: 'network:read network:publish network:negotiate'
      })
    }

    // Device Flow token poll: pending -> slow_down -> issued
    if (req.method === 'POST' && url.pathname === '/v1/auth/device/token') {
      pollCount++
      if (pollCount === 1) {
        return send(400, {
          error: 'authorization_pending',
          error_description: 'Waiting for user approval.'
        })
      }
      if (pollCount === 2) {
        return send(400, {
          error: 'slow_down',
          error_description: 'Polling too fast.'
        })
      }
      return send(200, {
        access_token: issuedToken,
        token_type: 'Bearer',
        token_id: 'pat_test_01',
        token_prefix: issuedToken.slice(0, 12),
        scope: 'network:read network:publish network:negotiate',
        scopes: ['network:read', 'network:publish', 'network:negotiate'],
        expires_in: 7776000,
        expires_at: '2027-03-08T12:00:00Z',
        account_id: 'acc_alice_01'
      })
    }

    // External UCP profile mock
    if (req.method === 'GET' && url.pathname === '/merchant/.well-known/ucp') {
      return send(200, {
        ucp: { version: '2026-01-11', capabilities: ['dev.ucp.shopping.checkout'] },
        merchant: { name: 'Mock Merchant' }
      })
    }

    // Public discovery
    if (req.method === 'GET' && url.pathname === '/v1/network/discover') {
      const q = url.searchParams.get('q') || ''
      const kind = url.searchParams.get('kind') || 'document_collection'
      return send(200, {
        items: [
          {
            resource_id: resourceId,
            canonical_uri: 'knotport://alice/design-tokens',
            https_url: 'https://knotport.com/@alice/design-tokens',
            ucp_profile_url: 'https://knotport.com/@alice/design-tokens/.well-known/ucp',
            owner_display_name: '@alice',
            resource_kind: kind,
            visibility_tier: 'public_discoverable',
            title: `Design Tokens (${q})`,
            summary: 'Shared design system tokens',
            tags: ['design', 'tokens'],
            capabilities: ['com.knotport.snapshot'],
            transports: ['rest'],
            host_online: true,
            indexed_at: '2026-12-08T10:00:00Z'
          }
        ],
        total: 1,
        limit: Number(url.searchParams.get('limit') || 20),
        offset: 0
      })
    }

    // Public resolve
    if (req.method === 'GET' && url.pathname === '/v1/network/resolve') {
      return send(200, {
        resource_id: resourceId,
        canonical_uri: url.searchParams.get('uri'),
        https_url: 'https://knotport.com/@alice/design-tokens',
        ucp_profile_url: 'https://knotport.com/@alice/design-tokens/.well-known/ucp',
        owner_display_name: '@alice',
        resource_kind: 'document_collection',
        visibility_tier: 'public_discoverable',
        title: 'Design Tokens',
        summary: 'Shared design system tokens'
      })
    }

    // Auth check for protected routes
    const authHeader = req.headers.authorization || ''
    if (authHeader !== `Bearer ${issuedToken}`) {
      return send(401, {
        error: {
          code: 'INVALID_TOKEN',
          message: 'Personal access token is invalid, expired, or revoked.'
        }
      })
    }

    // Tokens list & revoke
    if (req.method === 'GET' && url.pathname === '/v1/auth/tokens') {
      return send(200, {
        tokens: [
          {
            token_id: 'pat_test_01',
            token_prefix: issuedToken.slice(0, 12),
            name: 'CLI token',
            scopes: ['network:read', 'network:publish'],
            expires_at: '2027-03-08T12:00:00Z'
          }
        ]
      })
    }

    if (req.method === 'DELETE' && url.pathname.startsWith('/v1/auth/tokens/')) {
      const id = decodeURIComponent(url.pathname.slice('/v1/auth/tokens/'.length))
      revokedTokenIds.push(id)
      res.statusCode = 204
      return res.end()
    }

    // Publisher attestation
    if (req.method === 'GET' && url.pathname === '/v1/network/attestation') {
      if (!attested) {
        return send(404, {
          error: {
            code: 'ATTESTATION_NOT_FOUND',
            message: 'No publisher attestation recorded for this account.'
          }
        })
      }
      return send(200, {
        account_id: 'acc_alice_01',
        terms_version: '2026-12-01',
        attested_at: '2026-12-08T12:00:00Z'
      })
    }

    if (req.method === 'POST' && url.pathname === '/v1/network/attestation') {
      const body = jsonBody()
      attested = Boolean(body.accepted)
      return send(200, {
        account_id: 'acc_alice_01',
        terms_version: body.terms_version || '2026-12-01',
        attested_at: '2026-12-08T12:00:00Z'
      })
    }

    // Publish resource
    if (req.method === 'POST' && url.pathname === '/v1/network/resources') {
      if (!attested) {
        return send(403, {
          error: {
            code: 'PUBLISHER_ATTESTATION_REQUIRED',
            message:
              "Publisher responsibility attestation (terms_version '2026-12-01') is required before publishing.",
            current_terms_version: '2026-12-01'
          }
        })
      }
      const body = jsonBody()
      return send(201, {
        resource_id: resourceId,
        canonical_uri: `knotport://alice/${body.resource_slug}`,
        https_url: `https://knotport.com/@alice/${body.resource_slug}`,
        resource_slug: body.resource_slug,
        resource_kind: body.resource_kind,
        title: body.title,
        visibility_tier: body.visibility_tier,
        status: 'active'
      })
    }

    // Upload static snapshot
    if (req.method === 'PUT' && url.pathname === `/v1/network/resources/${resourceId}/snapshot`) {
      const sha256 = crypto.createHash('sha256').update(rawBody).digest('hex')
      const record = {
        resource_id: resourceId,
        content_type: req.headers['content-type'],
        byte_size: rawBody.byteLength,
        content_sha256: sha256,
        snapshot_url: `http://127.0.0.1/v1/network/snapshots/${resourceId}`
      }
      uploadedSnapshots.push(record)
      return send(200, record)
    }

    // Unpublish resource
    if (req.method === 'DELETE' && url.pathname.startsWith('/v1/network/resources/')) {
      const id = decodeURIComponent(url.pathname.slice('/v1/network/resources/'.length))
      unpublishedResourceIds.push(id)
      res.statusCode = 204
      return res.end()
    }

    // Abuse report
    if (req.method === 'POST' && url.pathname === '/v1/network/reports') {
      const body = jsonBody()
      const report = {
        report_id: 'rep_001',
        resource_id: body.resource_id,
        reason: body.reason,
        status: 'open'
      }
      reports.push(report)
      return send(201, report)
    }

    return send(404, {
      error: { code: 'NOT_FOUND', message: `Unhandled ${req.method} ${url.pathname}` }
    })
  })

  return {
    server,
    state: {
      get pollCount() {
        return pollCount
      },
      get attested() {
        return attested
      },
      revokedTokenIds,
      unpublishedResourceIds,
      uploadedSnapshots,
      reports,
      resourceId
    }
  }
}

async function execCli(argv, opts = {}) {
  const out = []
  const err = []
  const code = await runCli(argv, {
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
    sleep: async () => {},
    isTTY: false,
    ...opts
  })
  return { code, stdout: out.join('\n'), stderr: err.join('\n') }
}

describe('CLI & MCP end-to-end integration against mock knotport-server', () => {
  let mock
  let baseUrl
  let configDir

  before(async () => {
    mock = createMockServer()
    await new Promise((resolve) => mock.server.listen(0, '127.0.0.1', resolve))
    const addr = mock.server.address()
    baseUrl = `http://127.0.0.1:${addr.port}`
    configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'knotport-net-e2e-'))
  })

  after(async () => {
    await new Promise((resolve) => mock.server.close(resolve))
    fs.rmSync(configDir, { recursive: true, force: true })
  })

  it('completes RFC 8628 Device Flow login, whoami, and tokens list/revoke', async () => {
    const loginRes = await execCli([
      'login',
      '--server',
      baseUrl,
      '--config-dir',
      configDir,
      '--json'
    ])
    assert.equal(loginRes.code, 0, loginRes.stderr)
    const loginJson = JSON.parse(loginRes.stdout)
    assert.equal(loginJson.authenticated, true)
    assert.equal(loginJson.mode, 'device_flow')
    assert.equal(loginJson.account_id, 'acc_alice_01')
    assert.equal(mock.state.pollCount, 3)

    const whoamiRes = await execCli(['whoami', '--config-dir', configDir, '--json'])
    assert.equal(whoamiRes.code, 0, whoamiRes.stderr)
    const whoamiJson = JSON.parse(whoamiRes.stdout)
    assert.equal(whoamiJson.authenticated, true)
    assert.equal(whoamiJson.account_id, 'acc_alice_01')
    assert.equal(whoamiJson.attestation, null)

    const listRes = await execCli(['tokens', 'list', '--config-dir', configDir, '--json'])
    assert.equal(listRes.code, 0, listRes.stderr)
    const listJson = JSON.parse(listRes.stdout)
    assert.equal(listJson.tokens.length, 1)
    assert.equal(listJson.tokens[0].token_id, 'pat_test_01')

    const revokeRes = await execCli([
      'tokens',
      'revoke',
      'pat_test_01',
      '--config-dir',
      configDir,
      '--json'
    ])
    assert.equal(revokeRes.code, 0, revokeRes.stderr)
    assert.deepEqual(mock.state.revokedTokenIds, ['pat_test_01'])
  })

  it('searches public resources and inspects knotport:// and external UCP URLs', async () => {
    const searchRes = await execCli([
      'search',
      'tokens',
      '--type',
      'document_collection',
      '--limit',
      '5',
      '--server',
      baseUrl,
      '--config-dir',
      configDir,
      '--json'
    ])
    assert.equal(searchRes.code, 0, searchRes.stderr)
    const searchJson = JSON.parse(searchRes.stdout)
    assert.equal(searchJson.items.length, 1)
    assert.equal(searchJson.items[0].title, 'Design Tokens (tokens)')

    const inspectKnotport = await execCli([
      'inspect',
      'knotport://alice/design-tokens',
      '--server',
      baseUrl,
      '--config-dir',
      configDir,
      '--json'
    ])
    assert.equal(inspectKnotport.code, 0, inspectKnotport.stderr)
    assert.equal(JSON.parse(inspectKnotport.stdout).title, 'Design Tokens')

    const inspectExternal = await execCli([
      'inspect',
      `${baseUrl}/merchant`,
      '--config-dir',
      configDir,
      '--json'
    ])
    assert.equal(inspectExternal.code, 0, inspectExternal.stderr)
    assert.equal(JSON.parse(inspectExternal.stdout).ucp.merchant.name, 'Mock Merchant')
  })

  it('blocks unsafe publish in preflight, then auto-attests and uploads clean snapshot', async () => {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'knotport-net-pub-'))
    try {
      const unsafeFile = path.join(workDir, 'unsafe.md')
      fs.writeFileSync(
        unsafeFile,
        'Leak: /Users/alice/private/key.pem and knp_live_1234567890abcdef\n',
        'utf8'
      )
      const blockedRes = await execCli([
        'publish',
        '--title',
        'Unsafe Doc',
        '--file',
        unsafeFile,
        '--config-dir',
        configDir,
        '--json'
      ])
      assert.equal(blockedRes.code, 2)
      const blockedJson = JSON.parse(blockedRes.stdout)
      assert.equal(blockedJson.error, 'PREFLIGHT_FAILED')
      assert.ok(blockedJson.findings.length >= 2)

      const cleanFile = path.join(workDir, 'guide.md')
      fs.writeFileSync(cleanFile, '# Public Guide\n\nSafe static documentation.\n', 'utf8')

      const pubRes = await execCli([
        'publish',
        '--title',
        'Public Guide',
        '--type',
        'document_collection',
        '--visibility',
        'public_discoverable',
        '--summary',
        'A clean guide',
        '--file',
        cleanFile,
        '--yes',
        '--config-dir',
        configDir,
        '--json'
      ])
      assert.equal(pubRes.code, 0, pubRes.stderr)
      const pubJson = JSON.parse(pubRes.stdout)
      assert.equal(pubJson.published, true)
      assert.equal(pubJson.attested_terms_version, '2026-12-01')
      assert.equal(mock.state.attested, true)
      assert.equal(mock.state.uploadedSnapshots.length, 1)
      assert.equal(mock.state.uploadedSnapshots[0].content_type, 'text/markdown')
    } finally {
      fs.rmSync(workDir, { recursive: true, force: true })
    }
  })

  it('supports report, unpublish, and logout', async () => {
    const reportRes = await execCli([
      'report',
      mock.state.resourceId,
      '--reason',
      'phishing',
      '--details',
      'Impersonates another publisher',
      '--config-dir',
      configDir,
      '--json'
    ])
    assert.equal(reportRes.code, 0, reportRes.stderr)
    const reportJson = JSON.parse(reportRes.stdout)
    assert.equal(reportJson.report_id, 'rep_001')
    assert.equal(reportJson.reason, 'phishing')

    const unpubRes = await execCli([
      'unpublish',
      mock.state.resourceId,
      '--config-dir',
      configDir,
      '--json'
    ])
    assert.equal(unpubRes.code, 0, unpubRes.stderr)
    assert.deepEqual(mock.state.unpublishedResourceIds, [mock.state.resourceId])
  })

  it('handles MCP stdio JSON-RPC initialize, tools/list, and tools/call', async () => {
    const input = new PassThrough()
    const output = new PassThrough()
    const responses = []
    output.on('data', (chunk) => {
      for (const line of chunk.toString('utf8').split('\n')) {
        if (line.trim()) {
          responses.push(JSON.parse(line))
        }
      }
    })

    const ctx = createDefaultContext({
      serverUrl: baseUrl,
      configOptions: { configDir }
    })

    const serverPromise = runMcpCommand(ctx, input, output)

    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'network_search',
          arguments: { query: 'mcp-test', limit: 3 }
        }
      },
      {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'network_publish',
          arguments: {
            title: 'Inline Safe Snapshot',
            snapshot_content: '# Clean\n\nNo secrets here.',
            snapshot_content_type: 'text/markdown'
          }
        }
      },
      {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: {
          name: 'network_publish',
          arguments: {
            title: 'Inline Unsafe Snapshot',
            snapshot_content: 'Leaked /Users/alice/secret.txt',
            snapshot_content_type: 'text/markdown'
          }
        }
      }
    ]

    for (const msg of messages) {
      input.write(`${JSON.stringify(msg)}\n`)
    }
    input.end()

    const code = await serverPromise
    assert.equal(code, 0)
    assert.equal(responses.length, 5)

    assert.equal(responses[0].id, 1)
    assert.equal(responses[0].result.serverInfo.name, 'knotport-network')

    assert.equal(responses[1].id, 2)
    const toolNames = responses[1].result.tools.map((t) => t.name)
    assert.deepEqual(toolNames, [
      'network_search',
      'network_inspect',
      'network_publish',
      'network_unpublish',
      'network_report'
    ])

    const searchPayload = JSON.parse(responses[2].result.content[0].text)
    assert.equal(searchPayload.items[0].title, 'Design Tokens (mcp-test)')

    const cleanPublishPayload = JSON.parse(responses[3].result.content[0].text)
    assert.equal(cleanPublishPayload.published, true)

    assert.equal(responses[4].result.isError, true)
    const unsafePayload = JSON.parse(responses[4].result.content[0].text)
    assert.equal(unsafePayload.error, 'PREFLIGHT_FAILED')
  })
})
