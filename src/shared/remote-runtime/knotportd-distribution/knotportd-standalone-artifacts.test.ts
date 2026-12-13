import { expect, it } from 'vitest'
import {
  KNOTPORTD_LAUNCHER_FILENAME,
  KNOTPORTD_NATIVE_CHAT_VISUALS_ARTIFACTS,
  KNOTPORTD_RIPGREP_LICENSE_ARTIFACTS,
  KNOTPORTD_SERVER_ENTRY_FILENAME,
  knotportdRipgrepArtifact,
  knotportdTemplateCommonFilenames,
  knotportdTemplatePackagedRipgrep
} from './knotportd-artifacts'
import { knotportdStandaloneTemplateCommonFilenames } from './knotportd-standalone-artifacts'

function rootWorkerEntries(filenames: string[]): string[] {
  return filenames.filter((name) => !name.includes('/') && name.endsWith('.js')).sort()
}

// A misnamed or missing entry here only surfaces as "entry not found" when a worker
// first spawns on a remote host (#54917: the list named computer-use-sidecar-entry.js,
// which no build emits; the bundles emit computer-sidecar.js).
it('standalone slots ship exactly the Node slots’ worker entries', () => {
  const nodeWorkers = rootWorkerEntries(knotportdTemplateCommonFilenames([])).filter(
    // The compiled knotportd binary replaces the launcher and server bundles.
    (name) => name !== KNOTPORTD_LAUNCHER_FILENAME && name !== KNOTPORTD_SERVER_ENTRY_FILENAME
  )
  expect(rootWorkerEntries(knotportdStandaloneTemplateCommonFilenames([]))).toEqual(nodeWorkers)
})

// The build stages resources/licenses/ripgrep verbatim; a stale name here (the list
// used to declare ripgrep/licenses/COPYING) breaks full artifact hashing at build time.
it('standalone slots list exactly the staged ripgrep license files', () => {
  expect(
    knotportdStandaloneTemplateCommonFilenames([]).filter((name) =>
      name.startsWith('ripgrep/licenses/')
    )
  ).toEqual([...KNOTPORTD_RIPGREP_LICENSE_ARTIFACTS])
})

// Same staging, same risk: the list used to declare native-chat-visuals/*.png files
// that no longer exist in resources/native-chat-visuals.
it('standalone slots list exactly the staged native-chat-visuals files', () => {
  expect(
    knotportdStandaloneTemplateCommonFilenames([]).filter((name) =>
      name.startsWith('native-chat-visuals/')
    )
  ).toEqual([...KNOTPORTD_NATIVE_CHAT_VISUALS_ARTIFACTS])
})

// Desktop packaging deduplicates ripgrep in every template; a schema-6 standalone
// manifest must stay referenceable or the post-compaction verify refuses the app.
it('accepts packaged ripgrep references for schema 5 and standalone schema 6', () => {
  for (const schemaVersion of [5, 6]) {
    expect(knotportdTemplatePackagedRipgrep(schemaVersion, 'darwin-arm64', true)).toBe(
      knotportdRipgrepArtifact('darwin-arm64')
    )
  }
  expect(() => knotportdTemplatePackagedRipgrep(3, 'darwin-arm64', true)).toThrow(
    /Invalid packaged ripgrep/
  )
})
