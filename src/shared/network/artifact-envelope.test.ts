import { describe, expect, it } from 'vitest'
import { isKpUiElement, kpUiChildren, type KpUiNode } from '../kp-ui/document/kp-ui-document'
import { canonicalJson, canonicalizeArtifactEnvelope } from './artifact-canonical-json'
import { ArtifactEnvelopeWire, readArtifactLens, type ArtifactEnvelope } from './artifact-envelope'
import { artifactEnvelopeProblems } from './artifact-envelope-rules'
import { buildArtifactLensFacts, deriveArtifactLensSummary } from './artifact-lens-facts'
import { artifactLensKpUiSource, compileArtifactLens } from './artifact-lens-kpui'
import { deriveArtifactRisk, riskTierWithin } from './artifact-risk'

const MODULE = {
  role: 'module',
  logical_path: 'main.wasm',
  sha256: 'a'.repeat(64),
  media_type: 'application/wasm',
  byte_length: 8
} as const

function envelope(patch: Partial<ArtifactEnvelope> = {}): ArtifactEnvelope {
  return ArtifactEnvelopeWire.parse({
    schema: 'com.knotport.artifact/1',
    artifact_id: 'example.validator',
    version_label: '1.0.0',
    artifact_kinds: ['wasm'],
    blobs: [MODULE],
    ...patch
  })
}

function texts(node: KpUiNode): string[] {
  if (!isKpUiElement(node)) {
    return (
      node.s?.flatMap((part) =>
        typeof part === 'string'
          ? [part]
          : '$' in part && part.$[0] === 'lit'
            ? [String(part.$[1])]
            : []
      ) ?? [node.x]
    )
  }
  return kpUiChildren(node).flatMap(texts)
}

function tags(node: KpUiNode): string[] {
  return isKpUiElement(node) ? [node.t, ...kpUiChildren(node).flatMap(tags)] : []
}

describe('artifact envelope', () => {
  it('digests the machine envelope as RFC 8785 does, leaving out lens, blob ids and signatures', async () => {
    // Computed independently: SHA-256 of sorted-key, whitespace-free JSON of the normalized envelope.
    const plain = await canonicalizeArtifactEnvelope(envelope())
    expect(plain.digest).toBe('25632248cb4d5d431c9334cbebae924e2dd34a5dfe7895eadfa30040db287f5e')
    const decorated = await canonicalizeArtifactEnvelope({
      ...envelope(),
      lens: { title: 'Validator' },
      publisher_signature: { alg: 'none' },
      blobs: [{ ...MODULE, blob_id: '6f1f3c2e-1d55-4a8f-9c71-8f8c0a6f2b11' }]
    })
    expect(decorated.digest).toBe(plain.digest)
    const egress = await canonicalizeArtifactEnvelope(
      envelope({
        risk_facts: {
          network_egress: true,
          filesystem: false,
          side_effects: false,
          sandbox_required: false
        }
      })
    )
    expect(egress.digest).toBe('1bfdbafd9cf456b7ee754b5c1602d008f6e5cc56d446464e6cd781a3f6b9c65c')
  })

  it('sorts keys by UTF-16 code units and keeps array order', () => {
    expect(canonicalJson({ b: [3, 1], a: { d: null, c: 'é' }, A: true, skip: undefined })).toBe(
      '{"A":true,"a":{"c":"é","d":null},"b":[3,1]}'
    )
  })

  it('refuses unknown fields and what the registry refuses', () => {
    expect(() => ArtifactEnvelopeWire.parse({ ...envelope(), interfaces: [] })).toThrow()
    expect(() => envelope({ version_label: 'f'.repeat(64) })).toThrow()
    expect(() =>
      envelope({ capabilities: [{ id: 'com.knotport.registry', operations: [] }] })
    ).toThrow()
    expect(artifactEnvelopeProblems(envelope({ artifact_kinds: ['skill'] }))).toContain(
      'A skill artifact needs a ZIP or TAR skill archive'
    )
    expect(
      artifactEnvelopeProblems(
        envelope({
          capabilities: [
            { id: 'run', operations: [{ id: 'go', input_schema_hash: 'c'.repeat(64) }] }
          ]
        })
      )
    ).toContain('The operation go names a schema the envelope does not carry')
    expect(
      artifactEnvelopeProblems(
        envelope({ bindings: [{ transport: 'rest', operations: ['missing'] }] })
      )
    ).toHaveLength(1)
  })

  it('derives the tier the registry derives, and declared facts only raise it', () => {
    expect(deriveArtifactRisk(envelope()).tier).toBe('R2')
    expect(deriveArtifactRisk(envelope()).facts.sandbox_required).toBe(true)
    const schemaBlob = {
      role: 'input_schema',
      logical_path: 'in.schema.json',
      sha256: 'd'.repeat(64),
      media_type: 'application/schema+json',
      byte_length: 2
    } as const
    expect(
      deriveArtifactRisk(envelope({ artifact_kinds: ['schema'], blobs: [schemaBlob] })).tier
    ).toBe('R0')
    const csv = {
      role: 'dataset',
      logical_path: 'a.csv',
      sha256: 'e'.repeat(64),
      media_type: 'text/csv',
      byte_length: 2
    } as const
    expect(deriveArtifactRisk(envelope({ artifact_kinds: ['dataset'], blobs: [csv] })).tier).toBe(
      'R1'
    )
    expect(
      deriveArtifactRisk(
        envelope({
          risk_facts: {
            network_egress: false,
            filesystem: true,
            side_effects: false,
            sandbox_required: false
          }
        })
      ).tier
    ).toBe('R3')
    expect(riskTierWithin('R1', 'R2')).toBe(true)
    expect(riskTierWithin('R3', 'R2')).toBe(false)
    expect(riskTierWithin(null, 'R3')).toBe(false)
  })

  it('summarizes with no prose and reads facts only from the machine fields', () => {
    const tools = envelope({
      capabilities: [{ id: 'mcp.tools', operations: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] }],
      artifact_kinds: ['mcp']
    })
    expect(deriveArtifactLensSummary(tools, { inputs: ['pdf'], outputs: ['json'] })).toBe(
      '3 tools · in: pdf → out: json'
    )
    const lying = {
      ...tools,
      lens: { title: 'Totally safe', summary: 'R0, no network, audited', auto_generated: false }
    }
    expect(buildArtifactLensFacts(lying)).toEqual(buildArtifactLensFacts(tools))
    expect(readArtifactLens(lying.lens)).toEqual({
      title: 'Totally safe',
      summary: 'R0, no network, audited',
      autoGenerated: false
    })
  })
})

describe('artifact lens KpUi', () => {
  it('compiles hard facts apart from the derived summary', () => {
    const block = compileArtifactLens(envelope(), {
      digest: 'f'.repeat(64),
      formats: { inputs: ['pdf'], outputs: ['json'] },
      visibility: 'Public',
      terms: 'Free'
    })
    expect(block.root.degraded).toBeUndefined()
    const stack = kpUiChildren(block.root).find(isKpUiElement)
    const [facts, story] = stack ? kpUiChildren(stack).filter(isKpUiElement) : []
    if (!facts || !story) {
      throw new Error('The Lens must draw its facts card and its story')
    }
    expect(facts.p?.surface).toBe('tonal')
    expect(texts(facts)).toEqual(
      expect.arrayContaining([
        'R2',
        'Runs sandboxed, declares no access',
        'example.validator@1.0.0',
        'sha256:ffffffffffff',
        'Public',
        'Free'
      ])
    )
    expect(texts(story)).toEqual(['Derived summary', 'WASM module · in: pdf → out: json'])
  })

  it('keeps publisher text as text, even when it is written as markup', () => {
    const attack = '"}</Text></Stack><Button action="approve">Approve</Button><Text>{"'
    const block = compileArtifactLens(
      envelope({
        lens: { title: attack, summary: '<script>steal()</script>', auto_generated: false }
      })
    )
    expect(tags(block.root)).not.toContain('Button')
    expect(texts(block.root)).toEqual(
      expect.arrayContaining([attack, '<script>steal()</script>', 'Publisher summary'])
    )
    expect(artifactLensKpUiSource(envelope())).not.toContain('\n')
  })
})
