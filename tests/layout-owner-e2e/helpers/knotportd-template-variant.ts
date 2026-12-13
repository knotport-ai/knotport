// Change only template build identity to model an app update bundling a newer knotportd.
import { createHash } from 'node:crypto'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  KNOTPORTD_TEMPLATE_MANIFEST_FILENAME,
  KNOTPORTD_VERSION
} from '../../../src/shared/remote-runtime/knotportd-distribution/knotportd-artifacts'

const ENTRY = 'knotportd.js'

/** Rewrites `templateDir` in place; its manifest keeps verifying. */
export function makeKnotportdTemplateVariant(templateDir: string, tag: string): void {
  const entry = path.join(templateDir, ENTRY)
  appendFileSync(entry, `\n// knotportd e2e template variant ${tag}\n`)
  const manifestPath = path.join(templateDir, KNOTPORTD_TEMPLATE_MANIFEST_FILENAME)
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  manifest.commonSha256[ENTRY] = createHash('sha256').update(readFileSync(entry)).digest('hex')
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
}

/** The host's activation record, read the way a client reads it. */
export function readHostKnotportdActivation(exec: (command: string) => string): {
  active?: string
  previous?: string
  activeAppVersion?: string
} {
  return JSON.parse(exec('cat "$HOME/.knotport-remote/knotportd-active.json"'))
}

export function isKnotportdFullVersion(value: unknown): boolean {
  return typeof value === 'string' && value.startsWith(`${KNOTPORTD_VERSION}+`)
}
