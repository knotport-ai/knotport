// Params of the machine-artifact methods: envelope extraction (preview only), publishing a dropped
// path, pasted text or manifest as an artifact version, and reading or deprecating versions.
import * as z from 'zod'
import { VisibilityLevelWire } from '../../ucp/ucp-resource-wire'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

const Id = () => z.string().trim().min(1).max(128)

/** What was dropped: a local path, pasted text, or only a manifest. Prose is always optional. */
function extractShape() {
  return {
    path: z.string().trim().min(1).max(4096).optional(),
    /** A public https document, fetched with no credential. */
    url: z
      .string()
      .trim()
      .url()
      .max(2048)
      .refine((value) => value.startsWith('https://'), { message: 'Use an https:// address.' })
      .optional(),
    text: z
      .string()
      .min(1)
      .max(2 * 1024 * 1024)
      .optional(),
    /** A file name for pasted text, which picks how it is read. */
    name: z.string().trim().min(1).max(255).optional(),
    manifest: z.record(z.string(), z.unknown()).optional(),
    artifactId: z.string().trim().min(1).max(120).optional(),
    versionLabel: z.string().trim().min(1).max(120).optional(),
    title: z.string().trim().min(1).max(120).optional(),
    summary: z.string().trim().min(1).max(1000).optional()
  }
}

const oneSource = (value: { path?: string; url?: string; text?: string; manifest?: unknown }) => {
  const sources = [value.path, value.url, value.text].filter((entry) => entry !== undefined)
  return sources.length === 1 || (sources.length === 0 && value.manifest !== undefined)
}

const ONE_SOURCE_MESSAGE = 'Give one of path, url or text, or a manifest on its own.'

export const NetworkEnvelopeExtractParams = lazyZodSchema(() =>
  z.object(extractShape()).refine(oneSource, { message: ONE_SOURCE_MESSAGE })
)
export type NetworkEnvelopeExtractInput = z.infer<typeof NetworkEnvelopeExtractParams>

export const NetworkArtifactPublishParams = lazyZodSchema(() =>
  z
    .object({
      ...extractShape(),
      /** Publish as a new version of this resource. */
      resourceId: Id().optional(),
      visibility: VisibilityLevelWire.optional(),
      slug: z
        .string()
        .trim()
        .regex(/^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])?$/)
        .optional(),
      tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
      dryRun: z.boolean().optional()
    })
    .refine(oneSource, { message: ONE_SOURCE_MESSAGE })
)
export type NetworkArtifactPublishInput = z.infer<typeof NetworkArtifactPublishParams>

export const NetworkVersionsListParams = lazyZodSchema(() =>
  z.object({
    resourceId: Id(),
    limit: z.number().int().min(1).max(100).optional(),
    offset: z.number().int().min(0).optional()
  })
)

export const NetworkVersionGetParams = lazyZodSchema(() =>
  z.object({ resourceId: Id(), versionRef: Id() })
)

export const NetworkVersionDeprecateParams = lazyZodSchema(() =>
  z.object({ resourceId: Id(), versionId: Id() })
)
