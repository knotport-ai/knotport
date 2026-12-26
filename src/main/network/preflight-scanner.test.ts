import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildStoredZip,
  buildWasmModule,
  writeArtifactFiles,
  type TempArtifactDir
} from './extractors/artifact-files.test-fixture'
import { extractArtifactEnvelope } from './extractors/extract-artifact-envelope'
import {
  looksLikeText,
  scanArtifactPreflight,
  scanPreflightMetadata,
  scanPreflightText
} from './preflight-scanner'

const gzipAsync = promisify(gzip)
const dirs: TempArtifactDir[] = []

async function scan(entries: Record<string, string | Uint8Array>) {
  const dir = await writeArtifactFiles(entries)
  dirs.push(dir)
  const extraction = await extractArtifactEnvelope({ kind: 'path', path: dir.root })
  return scanArtifactPreflight({ ...extraction, omitted: extraction.analysis.omitted })
}

function tarEntry(path: string, body: string): Buffer {
  const header = Buffer.alloc(512, 0)
  header.write(path, 0, 100)
  header.write('0000644\0', 100)
  header.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124)
  header[156] = 0x30
  header.write('ustar\0', 257)
  const data = Buffer.alloc(Math.ceil(body.length / 512) * 512, 0)
  data.write(body)
  return Buffer.concat([header, data])
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => dir.cleanup()))
})

describe('scanArtifactPreflight', () => {
  it('passes a clean WASM module with its schemas', async () => {
    const report = await scan({
      'run.wasm': buildWasmModule({ exports: ['run'] }),
      'input.schema.json': '{"type":"object"}'
    })
    expect(report.ok).toBe(true)
    expect(report.findings).toEqual([])
  })

  it('blocks credentials and home paths in any text file, naming file and line only', async () => {
    const report = await scan({
      'config.json': '{\n  "token": "ghp_abcdefghijklmnopqrstuvwxyz0123"\n}',
      'notes.md': `See ${['', 'Users', 'alex', 'plan.md'].join('/')}`
    })
    expect(report.ok).toBe(false)
    expect(report.findings.map((f) => [f.rule, f.file, f.line])).toEqual(
      expect.arrayContaining([
        ['provider-secret-key', 'config.json', 2],
        ['macos-home-path', 'notes.md', 1]
      ])
    )
    expect(JSON.stringify(report)).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz0123')
  })

  it('blocks script in static pages but not the same words in source files', async () => {
    const page = await scan({
      'index.html': '<p>Hi</p>\n<img src=x onerror="steal()">\n<script>go()</script>'
    })
    expect(page.findings.map((f) => f.rule)).toEqual(
      expect.arrayContaining(['inline-dom-handler', 'html-script-tag'])
    )
    const source = await scan({
      'SKILL.md': '---\nname: s\ndescription: d\n---\n',
      'scripts/run.js': 'const el = document.createElement("iframe")'
    })
    expect(source.findings.filter((f) => f.category === 'unsafe_html')).toEqual([])
  })

  it('blocks archive entries that climb out of their folder, in zip and tar.gz', async () => {
    const zip = await scan({
      'bundle.zip': buildStoredZip([
        { path: 'ok.txt', body: 'ok' },
        { path: '/etc/passwd', body: 'x' }
      ])
    })
    expect(zip.findings.map((f) => [f.rule, f.file])).toEqual([
      ['archive-path-traversal', 'bundle.zip!/etc/passwd']
    ])
    const tar = Buffer.concat([
      tarEntry('fine.md', 'fine'),
      tarEntry('../../evil.sh', 'boom'),
      Buffer.alloc(1024, 0)
    ])
    const tgz = await scan({ 'bundle.tar.gz': new Uint8Array(await gzipAsync(tar)) })
    expect(tgz.ok).toBe(false)
    expect(tgz.findings.map((f) => f.rule)).toEqual(['archive-path-traversal'])
  })

  it('warns about empty files it leaves out instead of dropping them silently', async () => {
    const report = await scan({ 'data.csv': 'a,b\n1,2\n', 'empty.txt': '' })
    expect(report.ok).toBe(true)
    expect(report.findings).toEqual([
      expect.objectContaining({ rule: 'file-left-out', file: 'empty.txt', severity: 'warn' })
    ])
  })
})

describe('text and metadata rules', () => {
  it('scans publish metadata like file text', () => {
    expect(
      scanPreflightMetadata({
        title: 'Ask me',
        summary: 'key sk-ant-abcdefghijklmnop',
        tags: ['ok']
      }).map((f) => f.file)
    ).toEqual(['metadata:summary'])
  })

  it('finds DSN passwords and PEM keys on the line they are on', () => {
    const findings = scanPreflightText(
      'a\npostgres://app:hunter2@db/app\n-----BEGIN RSA PRIVATE KEY-----',
      'env.txt'
    )
    expect(findings.map((f) => [f.rule, f.line])).toEqual([
      ['database-dsn-credentials', 2],
      ['private-key-pem', 3]
    ])
  })
})

describe('preflight content checks', () => {
  it('scans source files by content and refuses JSON the registry would quarantine', async () => {
    const fixture = await writeArtifactFiles({
      'tool/run.py': `API_KEY = "${['sk', 'live', '0123456789abcdefghijklmnop'].join('_')}"\n`,
      'tool/input.schema.json': JSON.stringify({ $ref: 'https://schemas.example.com/a.json' }),
      'tool/output.schema.json': '[1, 2]',
      'tool/local.schema.json': JSON.stringify({ properties: { a: { $ref: '#/$defs/a' } } })
    })
    try {
      const extraction = await extractArtifactEnvelope({
        kind: 'path',
        path: `${fixture.root}/tool`
      })
      const report = await scanArtifactPreflight({
        envelope: extraction.envelope,
        fileSet: extraction.fileSet
      })
      const rules = report.findings.map((finding) => `${finding.file}:${finding.rule}`)
      expect(rules).toContain('input.schema.json:external-ref')
      expect(rules).toContain('output.schema.json:invalid-schema')
      expect(rules.some((rule) => rule.startsWith('run.py:'))).toBe(true)
      expect(rules.some((rule) => rule.startsWith('local.schema.json'))).toBe(false)
      expect(report.ok).toBe(false)
    } finally {
      await fixture.cleanup()
    }
  })

  it('tells text from binary by its first bytes', () => {
    expect(looksLikeText(new TextEncoder().encode('#!/bin/sh\necho héllo\n'))).toBe(true)
    expect(looksLikeText(new Uint8Array([0x00, 0x61, 0x73, 0x6d]))).toBe(false)
    expect(looksLikeText(new Uint8Array([0xff, 0xfe, 0xfd, 0x41, 0x42, 0x43, 0x44]))).toBe(false)
  })
})
