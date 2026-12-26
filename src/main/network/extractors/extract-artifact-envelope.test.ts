import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { artifactEnvelopeProblems } from '../../../shared/network/artifact-envelope-rules'
import {
  buildStoredZip,
  buildWasmModule,
  writeArtifactFiles,
  type TempArtifactDir
} from './artifact-files.test-fixture'
import { readWasmTables, wasmImportRisk } from './wasm-extractor'
import { extractArtifactEnvelope } from './extract-artifact-envelope'

const dirs: TempArtifactDir[] = []
async function files(entries: Record<string, string | Uint8Array>): Promise<string> {
  const dir = await writeArtifactFiles(entries)
  dirs.push(dir)
  return dir.root
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => dir.cleanup()))
})

const PDF_INPUT = JSON.stringify({
  type: 'string',
  contentEncoding: 'base64',
  contentMediaType: 'application/pdf'
})
const JSON_OUTPUT = JSON.stringify({ type: 'object', properties: { pages: { type: 'integer' } } })

describe('extractArtifactEnvelope', () => {
  it('reads a WASM module and its schemas with no prose, and digests it the same way twice', async () => {
    const wasm = buildWasmModule({ exports: ['convert', 'validate', '__data_end'] })
    expect(WebAssembly.validate(wasm)).toBe(true)
    const root = await files({
      'pdf-to-json.wasm': wasm,
      'input.schema.json': PDF_INPUT,
      'output.schema.json': JSON_OUTPUT
    })

    const first = await extractArtifactEnvelope({ kind: 'path', path: root })
    const again = await extractArtifactEnvelope({ kind: 'path', path: root })

    expect(first.envelope.artifact_kinds).toEqual(['wasm'])
    expect(first.envelope.artifact_id).toBe('pdf-to-json')
    expect(
      first.envelope.blobs.map((blob) => [blob.logical_path, blob.role, blob.media_type])
    ).toEqual([
      ['input.schema.json', 'input_schema', 'application/schema+json'],
      ['output.schema.json', 'output_schema', 'application/schema+json'],
      ['pdf-to-json.wasm', 'module', 'application/wasm']
    ])
    expect(first.envelope.capabilities).toEqual([
      { id: 'wasm.exports', operations: [{ id: 'convert' }, { id: 'validate' }] }
    ])
    expect(first.risk.tier).toBe('R2')
    expect(first.risk.facts).toEqual({
      network_egress: false,
      filesystem: false,
      side_effects: false,
      sandbox_required: true
    })
    expect(first.envelope.lens).toEqual({
      title: 'pdf-to-json',
      summary: '2 exports · in: pdf → out: json · 3 files',
      auto_generated: true
    })
    expect(first.digest).toMatch(/^[0-9a-f]{64}$/)
    expect(again.digest).toBe(first.digest)
    expect(artifactEnvelopeProblems(first.envelope)).toEqual([])
  })

  it('binds the one schema pair to a module with one export', async () => {
    const root = await files({
      'm.wasm': buildWasmModule({ exports: ['run'] }),
      'in.schema.json': PDF_INPUT,
      'out.schema.json': JSON_OUTPUT
    })
    const { envelope } = await extractArtifactEnvelope({ kind: 'path', path: root })
    const [operation] = envelope.capabilities[0]?.operations ?? []
    expect(operation?.input_schema_hash).toBe(
      envelope.blobs.find((b) => b.role === 'input_schema')?.sha256
    )
    expect(operation?.output_schema_hash).toBe(
      envelope.blobs.find((b) => b.role === 'output_schema')?.sha256
    )
  })

  it('reads WASI imports without running the module', async () => {
    const module = buildWasmModule({
      exports: ['main'],
      imports: [
        { module: 'wasi_snapshot_preview1', name: 'path_open' },
        { module: 'wasi_snapshot_preview1', name: 'fd_write' }
      ]
    })
    const root = await files({ 'tool.wasm': module })
    const tables = await readWasmTables({
      logicalPath: 'tool.wasm',
      absolutePath: join(root, 'tool.wasm'),
      byteLength: module.byteLength,
      head: module.subarray(0, 4096)
    })
    expect(tables?.imports.map((entry) => entry.name)).toEqual(['path_open', 'fd_write'])
    expect(wasmImportRisk(tables?.imports ?? []).filesystem).toBe(true)
    const { risk } = await extractArtifactEnvelope({ kind: 'path', path: root })
    expect(risk.tier).toBe('R3')
  })

  it('reads an MCP package and its tool list as one stdio server', async () => {
    const root = await files({
      'package.json': JSON.stringify({
        name: '@acme/pdf-mcp',
        version: '1.2.0',
        bin: { 'pdf-mcp': 'dist/index.js' },
        dependencies: { '@modelcontextprotocol/sdk': '^1.0.0' }
      }),
      'tools.json': JSON.stringify({
        tools: [
          {
            name: 'extract_text',
            inputSchema: { type: 'object' },
            annotations: { readOnlyHint: true, openWorldHint: false }
          },
          { name: 'split pages' }
        ]
      })
    })
    const { envelope, risk } = await extractArtifactEnvelope({ kind: 'path', path: root })
    expect(envelope.artifact_kinds).toEqual(['mcp'])
    expect(envelope.artifact_id).toBe('pdf-mcp')
    expect(envelope.version_label).toBe('1.2.0')
    expect(envelope.capabilities).toEqual([
      { id: 'mcp.tools', operations: [{ id: 'extract_text' }, { id: 'split.pages' }] }
    ])
    expect(envelope.bindings).toEqual([
      { transport: 'stdio', operations: ['extract_text', 'split.pages'] }
    ])
    expect(risk.tier).toBe('R3')
  })

  it('keeps a read-only, closed-world tool list at the sandbox tier', async () => {
    const root = await files({
      'tools.json': JSON.stringify([
        { name: 'lookup', annotations: { readOnlyHint: true, openWorldHint: false } }
      ])
    })
    const { envelope, risk } = await extractArtifactEnvelope({ kind: 'path', path: root })
    expect(envelope.artifact_kinds).toEqual(['mcp'])
    expect(risk.tier).toBe('R2')
    expect(risk.facts.network_egress).toBe(false)
  })

  it('packs a skill folder into the same tar every time', async () => {
    const root = await files({
      'SKILL.md':
        '---\nname: release-notes\ndescription: Drafts release notes.\n---\n# Release notes\n',
      'reference.md': 'Format.'
    })
    const first = await extractArtifactEnvelope({ kind: 'path', path: root })
    const again = await extractArtifactEnvelope({ kind: 'path', path: root })
    expect(first.envelope.artifact_kinds).toEqual(['skill'])
    expect(first.envelope.blobs).toHaveLength(1)
    expect(first.envelope.blobs[0]).toMatchObject({
      role: 'skill_archive',
      logical_path: 'release-notes.tar',
      media_type: 'application/x-tar'
    })
    expect(first.analysis.contents.map((entry) => entry.path)).toEqual(['SKILL.md', 'reference.md'])
    expect(again.envelope.blobs[0]?.sha256).toBe(first.envelope.blobs[0]?.sha256)
    expect(again.digest).toBe(first.digest)
    expect(first.risk.tier).toBe('R2')
  })

  it('reads OpenAPI YAML into a REST binding with declared egress', async () => {
    const root = await files({
      'openapi.yaml':
        'openapi: 3.1.0\ninfo:\n  title: Invoice API\n  version: 2.0.0\nservers:\n  - url: https://api.example.com/v2\npaths:\n  /invoices:\n    get:\n      operationId: listInvoices\n    post:\n      operationId: createInvoice\n      requestBody:\n        content:\n          application/json: {}\n'
    })
    const { envelope, risk } = await extractArtifactEnvelope({ kind: 'path', path: root })
    expect(envelope.artifact_kinds).toEqual(['document'])
    expect(envelope.bindings).toEqual([
      {
        transport: 'rest',
        endpoint: 'https://api.example.com/v2',
        operations: ['listInvoices', 'createInvoice']
      }
    ])
    expect(envelope.capabilities[0]).toMatchObject({ id: 'rest.operations', version: '3.1.0' })
    expect(risk.facts).toMatchObject({ network_egress: true, side_effects: true })
    expect(risk.tier).toBe('R3')
  })

  it('gives schemas alone R0 and datasets R1', async () => {
    const schemas = await extractArtifactEnvelope({
      kind: 'path',
      path: await files({ 'order.schema.json': JSON_OUTPUT })
    })
    expect(schemas.envelope.artifact_kinds).toEqual(['schema'])
    expect(schemas.risk.tier).toBe('R0')
    const parquet = new Uint8Array([0x50, 0x41, 0x52, 0x31, 0, 0, 0x50, 0x41, 0x52, 0x31])
    const data = await extractArtifactEnvelope({
      kind: 'path',
      path: await files({
        'sales.csv': 'region,total\nnorth,3\n',
        'events.jsonl': '{"id":1,"kind":"view"}\n',
        'cube.parquet': parquet
      })
    })
    expect(data.envelope.artifact_kinds).toEqual(['dataset'])
    expect(data.envelope.blobs.map((blob) => blob.role)).toEqual(['dataset', 'dataset', 'dataset'])
    expect(data.risk.tier).toBe('R1')
  })

  it('lists a zip with each file hashed, and keeps unsafe entries apart', async () => {
    const zip = buildStoredZip([
      { path: 'readme.md', body: 'hello' },
      { path: '../escape.sh', body: 'rm -rf /' }
    ])
    const { envelope, archives, analysis } = await extractArtifactEnvelope({
      kind: 'path',
      path: await files({ 'bundle.zip': zip })
    })
    expect(envelope.artifact_kinds).toEqual(['bundle'])
    expect(envelope.blobs[0]).toMatchObject({ role: 'bundle', media_type: 'application/zip' })
    expect(analysis.contents).toEqual([
      {
        path: 'readme.md',
        sha256: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
        byteLength: 5
      }
    ])
    expect(archives['bundle.zip']?.unsafe).toEqual([{ path: '../escape.sh', reason: 'path' }])
  })

  it('names pasted text by its shape and reads an agent card from it', async () => {
    const card = JSON.stringify({
      name: 'Travel planner',
      version: '1.0.0',
      url: 'https://agents.example.com/a2a',
      skills: [{ id: 'plan_trip', inputModes: ['text/plain'], outputModes: ['application/json'] }]
    })
    const { envelope, analysis } = await extractArtifactEnvelope({ kind: 'inline', text: card })
    expect(envelope.bindings).toEqual([
      { transport: 'a2a', endpoint: 'https://agents.example.com/a2a', operations: ['plan_trip'] }
    ])
    expect(analysis.formats).toContain('a2a_agent_card')
    expect(envelope.artifact_id).toBe('Travel-planner')
  })

  it('takes a supplied manifest for names and lens, but never fewer facts than extraction', async () => {
    const root = await files({ 'tools.json': JSON.stringify([{ name: 'lookup' }]) })
    const manifest = {
      schema: 'com.knotport.artifact/1',
      artifact_id: 'acme.lookup',
      version_label: '3.0.0',
      artifact_kinds: ['mcp'],
      blobs: [
        {
          role: 'manifest',
          logical_path: 'x.json',
          sha256: 'b'.repeat(64),
          media_type: 'application/json',
          byte_length: 2
        }
      ],
      risk_facts: { network_egress: false, side_effects: false },
      lens: { title: 'Lookup', summary: 'Looks things up.', auto_generated: false }
    }
    const { envelope, risk } = await extractArtifactEnvelope(
      { kind: 'path', path: root },
      { manifest }
    )
    expect(envelope.artifact_id).toBe('acme.lookup')
    expect(envelope.version_label).toBe('3.0.0')
    expect(envelope.blobs.map((blob) => blob.logical_path)).toEqual(['tools.json'])
    expect(risk.facts.network_egress).toBe(true)
    expect(envelope.lens).toEqual({
      title: 'Lookup',
      summary: 'Looks things up.',
      auto_generated: false
    })
  })
})
