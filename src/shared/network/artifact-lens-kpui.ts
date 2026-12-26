// Compiles an artifact envelope into a KpUi block: the Human Inspection Lens. The first card holds
// only facts read from the machine envelope (risk tier and facts, kinds, I/O schemas, digest,
// version, dry run, terms); the optional title and summary sit apart below it and say whether code
// derived them. Every value is a quoted string literal, so artifact text can never become markup.
import { compileKpUiBlock } from '../kp-ui/compiler/kp-ui-block-compiler'
import type { KpUiBlock } from '../kp-ui/document/kp-ui-document'
import {
  readArtifactLens,
  type ArtifactEnvelope,
  type ArtifactKind,
  type ArtifactRiskTier
} from './artifact-envelope'
import {
  buildArtifactLensFacts,
  deriveArtifactLensSummary,
  type ArtifactIoFormats,
  type ArtifactOperationNoun
} from './artifact-lens-facts'

export type ArtifactLensWords = {
  readonly checked: string
  readonly tier: Readonly<Record<ArtifactRiskTier, string>>
  readonly network: string
  readonly files: string
  readonly sideEffects: string
  readonly sandbox: string
  readonly declared: string
  readonly none: string
  readonly required: string
  readonly notNeeded: string
  readonly kinds: Readonly<Record<ArtifactKind, string>>
  readonly input: string
  readonly output: string
  readonly unpublished: string
  readonly dryRunPassed: string
  readonly dryRunFailed: string
  readonly noDryRun: string
  readonly visibility: string
  readonly terms: string
  readonly derivedSummary: string
  readonly publisherSummary: string
  readonly operations: (count: number, noun: ArtifactOperationNoun) => string
}

export const DEFAULT_ARTIFACT_LENS_WORDS: ArtifactLensWords = {
  checked: 'Read from the manifest',
  tier: {
    R0: 'Schemas only',
    R1: 'Static files, nothing runs',
    R2: 'Runs sandboxed, declares no access',
    R3: 'Declares network, file or side-effect access'
  },
  network: 'Network',
  files: 'Files',
  sideEffects: 'Side effects',
  sandbox: 'Sandbox',
  declared: 'Declared',
  none: 'None',
  required: 'Required',
  notNeeded: 'Not needed',
  kinds: {
    wasm: 'WASM',
    binary: 'Binary',
    bundle: 'Bundle',
    skill: 'Skill',
    dataset: 'Dataset',
    schema: 'Schema',
    mcp: 'MCP',
    document: 'Document'
  },
  input: 'In',
  output: 'Out',
  unpublished: 'Not published yet',
  dryRunPassed: 'Dry run passed',
  dryRunFailed: 'Dry run failed',
  noDryRun: 'No dry run',
  visibility: 'Visibility',
  terms: 'Terms',
  derivedSummary: 'Derived summary',
  publisherSummary: 'Publisher summary',
  operations: (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`
}

export type ArtifactLensOptions = {
  readonly digest?: string | null
  readonly words?: ArtifactLensWords
  /** Format tokens a local extraction read; a published envelope alone carries schema hashes. */
  readonly formats?: ArtifactIoFormats
  /** Already-localized labels for the resource's visibility and terms, when it has them. */
  readonly visibility?: string | null
  readonly terms?: string | null
}

const RISK_TONE: Readonly<Record<ArtifactRiskTier, string>> = {
  R0: 'neutral',
  R1: 'neutral',
  R2: 'neutral',
  R3: 'warning'
}

/** A KpUi string literal: control characters dropped, quotes and backslashes escaped. */
export function kpUiLiteral(text: string): string {
  // oxlint-disable-next-line no-control-regex -- control bytes are what the literal must not carry.
  const clean = text.replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, 600)
  return `{"${clean.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"}`
}

type TextStyle = { readonly muted?: boolean; readonly small?: boolean; readonly medium?: boolean }

const text = (value: string, style: TextStyle = {}): string =>
  `<Text${style.muted ? ' tone="muted"' : ''}${style.small ? ' size="sm"' : ''}${style.medium ? ' weight="medium"' : ''}>${kpUiLiteral(value)}</Text>`
const badge = (value: string, tone = 'neutral'): string =>
  `<Badge tone="${tone}">${kpUiLiteral(value)}</Badge>`
const metric = (label: string, value: string): string =>
  `<Metric label=${kpUiLiteral(label)} value=${kpUiLiteral(value)} />`
const row = (children: readonly string[]): string =>
  `<Row gap="sm" wrap align="center">${children.join('')}</Row>`
const MUTED_SMALL: TextStyle = { muted: true, small: true }

function factsCard(envelope: ArtifactEnvelope, options: ArtifactLensOptions): string {
  const words = options.words ?? DEFAULT_ARTIFACT_LENS_WORDS
  const facts = buildArtifactLensFacts(envelope, options.digest ?? null)
  const flag = (on: boolean): string => (on ? words.declared : words.none)
  const lines = [
    row([
      badge(facts.tier, RISK_TONE[facts.tier]),
      text(words.tier[facts.tier], { medium: true }),
      text(words.checked, MUTED_SMALL)
    ]),
    `<Grid cols={4} gap="sm">${[
      metric(words.network, flag(facts.risk.network_egress)),
      metric(words.files, flag(facts.risk.filesystem)),
      metric(words.sideEffects, flag(facts.risk.side_effects)),
      metric(words.sandbox, facts.risk.sandbox_required ? words.required : words.notNeeded)
    ].join('')}</Grid>`,
    row(facts.kinds.map((kind) => badge(words.kinds[kind])))
  ]
  const inputs = options.formats?.inputs ?? []
  const outputs = options.formats?.outputs ?? []
  const inSide = [
    ...inputs.slice(0, 3).map((t) => badge(t)),
    ...(facts.inputSchema ? [text(facts.inputSchema, MUTED_SMALL)] : [])
  ]
  const outSide = [
    ...outputs.slice(0, 3).map((t) => badge(t)),
    ...(facts.outputSchema ? [text(facts.outputSchema, MUTED_SMALL)] : [])
  ]
  const io = [
    ...(inSide.length > 0 ? [text(words.input, MUTED_SMALL), ...inSide] : []),
    ...(inSide.length > 0 && outSide.length > 0 ? [text('→', MUTED_SMALL)] : []),
    ...(outSide.length > 0 ? [text(words.output, MUTED_SMALL), ...outSide] : []),
    ...(facts.operationCount > 0
      ? [text(words.operations(facts.operationCount, facts.operationNoun), { small: true })]
      : [])
  ]
  if (io.length > 0) {
    lines.push(row(io))
  }
  lines.push(
    row([
      text(`${facts.id}@${facts.version}`, { small: true }),
      text(facts.shortDigest ?? words.unpublished, MUTED_SMALL),
      facts.dryRun
        ? badge(
            facts.dryRun === 'passed' ? words.dryRunPassed : words.dryRunFailed,
            facts.dryRun === 'passed' ? 'neutral' : 'warning'
          )
        : text(words.noDryRun, MUTED_SMALL)
    ])
  )
  const terms = [
    ...(options.visibility
      ? [text(words.visibility, MUTED_SMALL), text(options.visibility, { small: true })]
      : []),
    ...(options.terms ? [text(words.terms, MUTED_SMALL), text(options.terms, { small: true })] : [])
  ]
  if (terms.length > 0) {
    lines.push(row(terms))
  }
  return `<Stack gap="sm" surface="tonal">${lines.join('')}</Stack>`
}

function storyCard(envelope: ArtifactEnvelope, options: ArtifactLensOptions): string {
  const words = options.words ?? DEFAULT_ARTIFACT_LENS_WORDS
  const lens = readArtifactLens(envelope.lens)
  const derived = lens.autoGenerated || !lens.summary
  const summary = lens.summary ?? deriveArtifactLensSummary(envelope, options.formats)
  return `<Stack gap="sm">${[
    text(derived ? words.derivedSummary : words.publisherSummary, MUTED_SMALL),
    ...(lens.title ? [text(lens.title, { medium: true })] : []),
    text(summary)
  ].join('')}</Stack>`
}

/** The Lens as KpUi source, ready for a KpUi block view. */
export function artifactLensKpUiSource(
  envelope: ArtifactEnvelope,
  options: ArtifactLensOptions = {}
): string {
  return `<Stack gap="md">${factsCard(envelope, options)}${storyCard(envelope, options)}</Stack>`
}

/** The Lens compiled to a KpUi block. */
export function compileArtifactLens(
  envelope: ArtifactEnvelope,
  options: ArtifactLensOptions = {}
): KpUiBlock {
  return compileKpUiBlock(artifactLensKpUiSource(envelope, options))
}
