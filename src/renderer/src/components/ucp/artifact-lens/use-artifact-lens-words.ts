// The Lens's labels in the reader's language. The facts are read from the manifest; only these
// words come from the catalog.
import { useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { ArtifactLensWords } from '../../../../../shared/network/artifact-lens-kpui'

export function useArtifactLensWords(): ArtifactLensWords {
  const t = useTranslate()
  return useMemo(
    () => ({
      checked: t('ucp.lens.checked', 'Read from the manifest'),
      tier: {
        R0: t('ucp.lens.tierR0', 'Schemas only'),
        R1: t('ucp.lens.tierR1', 'Static files, nothing runs'),
        R2: t('ucp.lens.tierR2', 'Runs sandboxed, declares no access'),
        R3: t('ucp.lens.tierR3', 'Declares network, file or side-effect access')
      },
      network: t('ucp.lens.network', 'Network'),
      files: t('ucp.lens.files', 'Files'),
      sideEffects: t('ucp.lens.sideEffects', 'Side effects'),
      sandbox: t('ucp.lens.sandbox', 'Sandbox'),
      declared: t('ucp.lens.declared', 'Declared'),
      none: t('ucp.lens.none', 'None'),
      required: t('ucp.lens.required', 'Required'),
      notNeeded: t('ucp.lens.notNeeded', 'Not needed'),
      kinds: {
        wasm: 'WASM',
        binary: t('ucp.lens.kindBinary', 'Binary'),
        bundle: t('ucp.lens.kindBundle', 'Bundle'),
        skill: t('ucp.lens.kindSkill', 'Skill'),
        dataset: t('ucp.lens.kindDataset', 'Dataset'),
        schema: t('ucp.lens.kindSchema', 'Schema'),
        mcp: 'MCP',
        document: t('ucp.lens.kindDocument', 'Document')
      },
      input: t('ucp.lens.input', 'In'),
      output: t('ucp.lens.output', 'Out'),
      unpublished: t('ucp.lens.unpublished', 'Not published yet'),
      dryRunPassed: t('ucp.lens.dryRunPassed', 'Dry run passed'),
      dryRunFailed: t('ucp.lens.dryRunFailed', 'Dry run failed'),
      noDryRun: t('ucp.lens.noDryRun', 'No dry run'),
      visibility: t('ucp.lens.visibility', 'Visibility'),
      terms: t('ucp.lens.terms', 'Terms'),
      derivedSummary: t('ucp.lens.derivedSummary', 'Derived summary'),
      publisherSummary: t('ucp.lens.publisherSummary', 'Publisher summary'),
      operations: (count, noun) =>
        noun === 'tool'
          ? t('ucp.lens.tools', '{{count}} tools', { count, defaultValue_one: '{{count}} tool' })
          : noun === 'export'
            ? t('ucp.lens.exports', '{{count}} exports', {
                count,
                defaultValue_one: '{{count}} export'
              })
            : noun === 'skill'
              ? t('ucp.lens.skills', '{{count}} skills', {
                  count,
                  defaultValue_one: '{{count}} skill'
                })
              : noun === 'step'
                ? t('ucp.lens.steps', '{{count}} steps', {
                    count,
                    defaultValue_one: '{{count}} step'
                  })
                : t('ucp.lens.operations', '{{count}} operations', {
                    count,
                    defaultValue_one: '{{count}} operation'
                  })
    }),
    [t]
  )
}
