import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { gt, valid } from 'semver'
import { parse } from 'yaml'
import {
  DEFAULT_UPDATE_FEED_URL,
  parseFeedUrl,
  planReleaseSync,
  readReleaseFiles,
  verifyMacFeed
} from './public-release-r2-plan.mjs'

// `wrangler r2 object put` sends one request and R2 refuses larger single uploads.
export const WRANGLER_MAX_BYTES = 300 * 1024 * 1024
const GITHUB_RELEASES = 'https://api.github.com/repos/knotport-ai/knotport/releases/tags'

/**
 * The upload command for one object. Credentials stay with the tool: wrangler uses its own
 * login, and the AWS CLI reads an R2 API token from its usual environment or profile.
 */
export function uploadCommand(
  entry,
  { backend, bucket, endpoint, wrangler = ['npx', 'wrangler'] }
) {
  if (backend === 'wrangler') {
    if (entry.size > WRANGLER_MAX_BYTES) {
      throw new Error(`${entry.name} is over wrangler's single-upload limit; use --backend s3`)
    }
    const [program, ...prefix] = wrangler
    return [
      program,
      [
        ...prefix,
        'r2',
        'object',
        'put',
        `${bucket}/${entry.key}`,
        '--file',
        entry.path,
        '--content-type',
        entry.contentType,
        '--cache-control',
        entry.cacheControl,
        '--remote'
      ]
    ]
  }
  if (backend === 's3') {
    if (!endpoint) {
      throw new Error('The s3 backend needs --endpoint https://<account>.r2.cloudflarestorage.com')
    }
    return [
      'aws',
      [
        's3api',
        'put-object',
        '--endpoint-url',
        endpoint,
        '--region',
        'auto',
        '--bucket',
        bucket,
        '--key',
        entry.key,
        '--body',
        entry.path,
        '--content-type',
        entry.contentType,
        '--cache-control',
        entry.cacheControl,
        '--metadata',
        `sha256=${entry.sha256}`,
        '--output',
        'json'
      ]
    ]
  }
  throw new Error('Choose --backend wrangler or --backend s3')
}

async function sha256Body(response) {
  const hash = createHash('sha256')
  for await (const chunk of response.body) {
    hash.update(chunk)
  }
  return hash.digest('hex')
}

function publicUrl(base, entry, prefix, cacheBust) {
  const path = prefix ? entry.key.slice(prefix.length + 1) : entry.key
  return `${base}/${path}${cacheBust ? `?verify=${cacheBust}` : ''}`
}

/** True when the public object already has these exact bytes. */
async function alreadyPublished(url, entry, request) {
  const response = await request(url, {
    headers: { 'Accept-Encoding': 'identity' },
    signal: AbortSignal.timeout(600_000)
  })
  if (response.status === 404) {
    await response.body?.cancel()
    return false
  }
  if (response.status !== 200) {
    await response.body?.cancel()
    throw new Error(`Could not read ${entry.key}: HTTP ${response.status}`)
  }
  if (response.headers.get('content-length') !== String(entry.size)) {
    await response.body?.cancel()
    return false
  }
  return (await sha256Body(response)) === entry.sha256
}

/** Requires HTTP 200 with the exact bytes and cache headers the plan uploaded. */
export async function verifyPublished(url, entry, request) {
  const response = await request(url, {
    headers: { 'Accept-Encoding': 'identity' },
    signal: AbortSignal.timeout(600_000)
  })
  const problems = []
  if (response.status !== 200) {
    problems.push(`HTTP ${response.status}`)
  }
  if (response.headers.get('content-length') !== String(entry.size)) {
    problems.push('content length')
  }
  if (response.headers.get('cache-control') !== entry.cacheControl) {
    problems.push('cache-control')
  }
  if (response.headers.get('content-type') !== entry.contentType) {
    problems.push('content-type')
  }
  if (response.headers.get('content-encoding')) {
    problems.push('content-encoding')
  }
  if (response.status !== 200) {
    await response.body?.cancel()
  } else if ((await sha256Body(response)) !== entry.sha256) {
    problems.push('SHA-256')
  }
  if (problems.length) {
    throw new Error(`${entry.key} failed verification: ${problems.join(', ')}`)
  }
}

/** Refuses to move the live feed back to an older version. */
export async function assertNoRollback(base, version, request) {
  const response = await request(`${base}/latest-mac.yml?verify=${randomUUID()}`, {
    signal: AbortSignal.timeout(30_000)
  })
  if (response.status === 404) {
    return
  }
  if (response.status !== 200) {
    throw new Error(`Could not read the live update feed: HTTP ${response.status}`)
  }
  const live = parse(await response.text())?.version
  if (valid(live) && gt(live, version)) {
    throw new Error(`The live feed already offers ${live}; refusing to roll it back to ${version}`)
  }
}

/** Requires each local file to match the GitHub release asset of the same name. */
export async function assertMatchesGitHub(version, files, request) {
  const response = await request(`${GITHUB_RELEASES}/v${version}`, {
    headers: { Accept: 'application/vnd.github+json' },
    credentials: 'omit',
    signal: AbortSignal.timeout(30_000)
  })
  if (response.status !== 200) {
    throw new Error(`Could not read GitHub release v${version}: HTTP ${response.status}`)
  }
  const { assets = [] } = await response.json()
  for (const file of files) {
    const asset = assets.find((item) => item.name === file.name)
    if (asset && (asset.size !== file.size || asset.digest !== `sha256:${file.sha256}`)) {
      throw new Error(`${file.name} differs from the GitHub release asset`)
    }
  }
}

export async function syncReleaseToR2(
  { directory, version, feedUrl, bucket, backend, endpoint, wrangler, promote, dryRun, github },
  { request = fetch, run = execFileSync, log = console.log, nonce = randomUUID } = {}
) {
  const { base, prefix } = parseFeedUrl(feedUrl)
  await verifyMacFeed(directory, version)
  const files = await readReleaseFiles(directory, version)
  const plan = planReleaseSync({ files, prefix, promote })
  for (const entry of plan) {
    log(
      `${entry.key}  ${entry.size} B  sha256:${entry.sha256.slice(0, 12)}…  ${entry.cacheControl}  ${entry.contentType}`
    )
  }
  if (dryRun) {
    log(`Dry run: ${plan.length} objects for ${bucket} at ${base}; nothing was uploaded.`)
    return { uploaded: [], skipped: [], plan }
  }
  if (github) {
    await assertMatchesGitHub(version, files, request)
  }
  if (promote) {
    await assertNoRollback(base, version, request)
  }
  const uploaded = []
  const skipped = []
  for (const entry of plan) {
    const url = publicUrl(base, entry, prefix, nonce())
    if (entry.kind === 'immutable' && (await alreadyPublished(url, entry, request))) {
      skipped.push(entry.key)
      log(`Already published: ${entry.key}`)
      continue
    }
    const [program, args] = uploadCommand(entry, { backend, bucket, endpoint, wrangler })
    run(program, args, { stdio: ['ignore', 'ignore', 'inherit'] })
    await verifyPublished(publicUrl(base, entry, prefix, nonce()), entry, request)
    if (entry.kind === 'manifest') {
      // Clients fetch the plain URL; it must already serve the new manifest.
      await verifyPublished(publicUrl(base, entry, prefix, null), entry, request)
    }
    uploaded.push(entry.key)
    log(`Uploaded and verified: ${entry.key}`)
  }
  return { uploaded, skipped, plan }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const { values } = parseArgs({
    options: {
      version: { type: 'string' },
      source: { type: 'string' },
      bucket: { type: 'string', default: process.env.KNOTPORT_R2_BUCKET },
      'feed-url': {
        type: 'string',
        default: process.env.KNOTPORT_UPDATE_CDN_URL || DEFAULT_UPDATE_FEED_URL
      },
      backend: { type: 'string', default: 'wrangler' },
      endpoint: { type: 'string', default: process.env.KNOTPORT_R2_S3_ENDPOINT },
      'no-promote': { type: 'boolean', default: false },
      'verify-github': { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false }
    }
  })
  if (!values.version || !values.source || !values.bucket) {
    throw new Error('Usage: --version 0.1.11 --source <release dir> --bucket <bucket> [--dry-run]')
  }
  await syncReleaseToR2({
    directory: resolve(values.source),
    version: values.version,
    feedUrl: values['feed-url'],
    bucket: values.bucket,
    backend: values.backend,
    endpoint: values.endpoint,
    wrangler: process.env.KNOTPORT_WRANGLER?.split(' ').filter(Boolean),
    promote: !values['no-promote'],
    dryRun: values['dry-run'],
    github: values['verify-github']
  })
}
