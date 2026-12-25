import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, statSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { gt, valid } from 'semver'
import { blockmapName } from './public-mac-blockmap.mjs'

const repo = 'knotport-ai/knotport'
const releases = `repos/${repo}/releases`
const downloads = `https://github.com/${repo}/releases`

export function validateProtocol(current, previous) {
  assert.ok(Number.isSafeInteger(previous) && previous > 0, 'Invalid previous daemon protocol')
  assert.ok(
    Number.isSafeInteger(current) && current >= previous,
    'Invalid or decreasing daemon protocol'
  )
}

export async function checkPreviousRelease(version, protocol, publishing, request = fetch) {
  const response = await request(`${downloads}/latest/download/latest-mac.yml`, {
    signal: AbortSignal.timeout(30_000)
  })
  assert.equal(response.status, 200, 'Could not read the latest public manifest')
  const latest = parse(await response.text())
  assert.ok(
    valid(latest.version) &&
      (gt(version, latest.version) || (!publishing && version === latest.version)),
    'Release version must advance Latest'
  )
  validateProtocol(protocol, latest.vendor?.daemonProtocolVersion)
  return latest.version
}

export function assetNames(version) {
  const zip = `Knotport-${version}-arm64-mac.zip`
  return [`Knotport-${version}-arm64.dmg`, zip, blockmapName(zip), 'latest-mac.yml']
}

async function digest(stream) {
  const hash = createHash('sha256')
  for await (const chunk of stream) {
    hash.update(chunk)
  }
  return `sha256:${hash.digest('hex')}`
}

export async function inventory(directory, version) {
  const assets = []
  for (const name of assetNames(version)) {
    const path = join(directory, name)
    assets.push({
      name,
      path,
      size: statSync(path).size,
      digest: await digest(createReadStream(path))
    })
  }
  return assets
}

export function validateDraft(release, id, tag, assets) {
  assert.equal(release.id, id)
  assert.equal(release.tag_name, tag)
  assert.equal(release.draft, true)
  assert.equal(release.prerelease, false)
  assert.equal(release.assets.length, assets.length)
  for (const local of assets) {
    const remote = release.assets.find((item) => item.name === local.name)
    assert.ok(remote && remote.state === 'uploaded', `Missing draft asset ${local.name}`)
    assert.equal(remote.size, local.size, local.name)
    assert.equal(remote.digest, local.digest, local.name)
  }
}

function github(...args) {
  return execFileSync('gh', args, { encoding: 'utf8' })
}

export async function verifyDownloads(version, assets, request = fetch) {
  for (const asset of assets) {
    const response = await request(`${downloads}/download/v${version}/${asset.name}`, {
      credentials: 'omit',
      headers: { 'Accept-Encoding': 'identity' },
      signal: AbortSignal.timeout(600_000)
    })
    assert.equal(response.status, 200, asset.name)
    assert.equal(response.headers.get('content-length'), String(asset.size), asset.name)
    assert.equal(await digest(response.body), asset.digest, asset.name)
  }
}

const fullSha = /^[0-9a-f]{40}$/

function verifyTag(api, tag, commit) {
  // The commits endpoint accepts branch names. Only the exact remote tag is authoritative.
  const ref = api(`repos/${repo}/git/ref/tags/${tag}`)
  assert.equal(ref.ref, `refs/tags/${tag}`, 'Expected the exact release tag, not a branch')
  const target = ref.object
  assert.match(target.sha, fullSha)
  let resolved = target
  if (target.type === 'tag') {
    const annotated = api(`repos/${repo}/git/tags/${target.sha}`)
    assert.equal(annotated.sha, target.sha)
    resolved = annotated.object
  }
  assert.equal(resolved.type, 'commit', 'Release tag must resolve directly to a commit')
  assert.equal(resolved.sha, commit, 'Release tag must point to the reviewed HEAD commit')
  return target.sha
}

function latestSnapshot(api, previousVersion) {
  const latest = api(`${releases}/latest`)
  assert.ok(
    Number.isSafeInteger(latest.id) && latest.draft === false && latest.prerelease === false,
    'Expected a published stable Latest release'
  )
  assert.equal(latest.tag_name, `v${previousVersion}`, 'Latest changed since manifest verification')
  return { id: latest.id, tag: latest.tag_name, updated: latest.updated_at }
}

export async function publishRelease(
  version,
  commit,
  assets,
  previousVersion,
  gh = github,
  request = fetch
) {
  assert.match(
    commit,
    fullSha,
    'Expected the exact HEAD commit SHA, not a branch or abbreviated ref'
  )
  assert.ok(
    valid(version) === version && valid(previousVersion) && gt(version, previousVersion),
    'Release version must advance Latest'
  )
  const tag = `v${version}`
  assert.deepEqual(
    assets.map((asset) => asset.name),
    assetNames(version)
  )
  const api = (...args) => JSON.parse(gh('api', ...args))
  const target = verifyTag(api, tag, commit)
  const previous = latestSnapshot(api, previousVersion)
  const draft = api(
    releases,
    '-X',
    'POST',
    '-f',
    `tag_name=${tag}`,
    '-f',
    `name=Knotport ${tag}`,
    '-F',
    'draft=true',
    '-F',
    'generate_release_notes=true'
  )
  assert.ok(Number.isSafeInteger(draft.id) && draft.draft && draft.tag_name === tag)
  const endpoint = `${releases}/${draft.id}`
  // On any failure before PATCH, leave the unpublished draft intact for inspection.
  gh('release', 'upload', tag, '--repo', repo, ...assets.map((asset) => asset.path))
  validateDraft(api(endpoint), draft.id, tag, assets)
  assert.equal(verifyTag(api, tag, commit), target, 'Release tag changed during upload')
  assert.deepEqual(latestSnapshot(api, previousVersion), previous, 'Latest changed during upload')
  const live = api(endpoint, '-X', 'PATCH', '-F', 'draft=false', '-f', 'make_latest=true')
  assert.equal(live.draft, false)
  assert.equal(live.id, draft.id)
  assert.equal(api(`${releases}/latest`).id, draft.id, 'Release is not Latest')
  await verifyDownloads(version, assets, request)
}
