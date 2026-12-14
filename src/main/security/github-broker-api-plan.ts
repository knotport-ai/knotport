import { githubBrokerRepository } from '../../shared/security/github-broker-contract'
import { refuse } from './github-broker-error'
import { planGithubGraphql } from './github-broker-graphql'
import { planGithubMerge } from './github-broker-merge-plan'
import type { GitHubCommandPlan } from './github-broker-command-plan'

function apiField(raw: string, typed: boolean): [string, unknown] {
  const separator = raw.indexOf('=')
  const key = raw.slice(0, separator)
  const value = raw.slice(separator + 1)
  if (separator < 1 || !/^[\w-]+$/.test(key)) {
    refuse('Use key=value for a brokered GitHub API field')
  }
  if (typed && /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?)$/.test(value)) {
    const parsed: unknown = JSON.parse(value)
    return [key, parsed]
  }
  return [key, value]
}

function objectInput(input: string): Record<string, unknown> {
  try {
    const data: unknown = JSON.parse(input)
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      return { ...data }
    }
  } catch {
    // Report malformed input without echoing its contents.
  }
  return refuse('GitHub API input must be a JSON object')
}

function scopedPath(endpoint: string, repository: string): URL {
  const expanded = endpoint
    .replace(/^\//, '')
    .replace(/^repos\/\{owner\}\/\{repo\}(?=\/|\?|$)/, `repos/${repository}`)
  const segments = (expanded.split('?')[0] ?? '').split('/').map((value) => {
    try {
      return decodeURIComponent(value)
    } catch {
      return refuse('Invalid escaping in GitHub API endpoint')
    }
  })
  if (
    segments.some((part) => !part || part === '.' || part === '..' || /[/\\%#?\p{Cc}]/u.test(part))
  ) {
    refuse('Invalid path in GitHub API endpoint')
  }
  const [root, owner, repo] = segments
  const scoped = root === 'repos' && githubBrokerRepository(`${owner}/${repo}`) === repository
  const accountRead = segments.length === 1 && (root === 'user' || root === 'rate_limit')
  if (!scoped && !accountRead) {
    refuse('This GitHub API endpoint is outside the enrolled repository')
  }
  const query = expanded.indexOf('?')
  const url = new URL(segments.map(encodeURIComponent).join('/'), 'https://api.github.com')
  if (query !== -1) {
    url.search = new URLSearchParams(expanded.slice(query + 1)).toString()
  }
  return url
}

export function planGithubApi(args: string[], repository: string): GitHubCommandPlan {
  let endpoint: string | undefined
  let method: string | undefined
  let input: Record<string, unknown> | undefined
  let accept: string | undefined
  const fields = new Map<string, unknown>()
  for (let index = 0; index < args.length; index++) {
    const raw = args[index]!
    if (!raw.startsWith('-')) {
      if (endpoint) {
        refuse('Supply one GitHub API endpoint')
      }
      endpoint = raw
      continue
    }
    const split = raw.indexOf('=')
    const name = split > 0 ? raw.slice(0, split) : raw
    const value = split > 0 ? raw.slice(split + 1) : args[++index]
    if (value === undefined) {
      refuse('A GitHub API option is missing its value')
    }
    switch (name) {
      case '-X':
      case '--method':
        method = value.toUpperCase()
        break
      case '-f':
      case '--raw-field':
      case '-F':
      case '--field': {
        const [key, field] = apiField(value, name === '-F' || name === '--field')
        fields.set(key, field)
        break
      }
      case '--input':
        input = objectInput(value)
        break
      case '--hostname':
        if (value !== 'github.com') {
          refuse('The GitHub owner capability is scoped to github.com')
        }
        break
      case '-H':
      case '--header': {
        const media =
          /^Accept:\s*(application\/vnd\.github(?:\+json|\.(?:diff|patch|json|raw\+json)))$/i
            .exec(value)?.[1]
            ?.toLowerCase()
        if (!media) {
          refuse('Only GitHub media type headers are supported by the API broker')
        }
        accept = media
        break
      }
      default:
        refuse(
          'This GitHub API option is unavailable in Knotport. Run it in your own terminal outside the chat.'
        )
    }
  }
  if (!endpoint) {
    refuse('A GitHub API endpoint is required')
  }
  if (endpoint === 'graphql' || endpoint === '/graphql') {
    if (method && method !== 'POST') {
      refuse('GitHub GraphQL uses POST')
    }
    const query = fields.get('query') ?? input?.query
    if (typeof query !== 'string') {
      refuse('A GitHub GraphQL query is required')
    }
    fields.delete('query')
    const vars = input?.variables
    const variables = {
      ...(vars && typeof vars === 'object' && !Array.isArray(vars) ? vars : {}),
      ...Object.fromEntries(fields)
    }
    const graphql = planGithubGraphql(query, variables, repository)
    return {
      operation: graphql.writable ? 'graphql-write' : 'graphql-read',
      path: '/graphql',
      graphql
    }
  }

  const url = scopedPath(endpoint, repository)
  const actualMethod = method ?? (fields.size || input ? 'POST' : 'GET')
  if (actualMethod === 'GET' && !input) {
    for (const [key, value] of fields) {
      url.searchParams.append(key, String(value))
    }
    const text =
      accept?.endsWith('.diff') || accept?.endsWith('.patch') || accept?.endsWith('.raw+json')
    return {
      operation: 'api-read',
      path: `${url.pathname}${url.search}`,
      accept,
      ...(text ? { format: 'text' } : {})
    }
  }
  const body = { ...input, ...Object.fromEntries(fields) }
  const target = url.pathname.slice(`/repos/${repository}`.length)
  if (actualMethod === 'PUT' && !url.search && /^\/pulls\/[1-9]\d*\/merge$/.test(target)) {
    if (
      Object.keys(body).some(
        (key) => !['merge_method', 'sha', 'commit_title', 'commit_message'].includes(key)
      )
    ) {
      refuse('These pull request merge options are unavailable in Knotport.')
    }
    return {
      operation: 'api-merge-approval',
      path: url.pathname.slice(0, -'/merge'.length),
      merge: planGithubMerge({
        method: body.merge_method,
        expectedHead: body.sha,
        title: body.commit_title,
        message: body.commit_message
      })
    }
  }
  if (
    actualMethod === 'POST' &&
    !url.search &&
    /^\/issues\/\d+\/comments$/.test(target) &&
    typeof body.body === 'string' &&
    body.body.trim()
  ) {
    return { operation: 'api-comment', path: url.pathname, body: { body: body.body } }
  }
  if (
    actualMethod === 'POST' &&
    !url.search &&
    /^\/pulls\/\d+\/reviews$/.test(target) &&
    typeof body.event === 'string' &&
    ['APPROVE', 'COMMENT', 'REQUEST_CHANGES'].includes(body.event)
  ) {
    return { operation: 'api-review', path: url.pathname, body }
  }
  return refuse(
    'This GitHub REST operation is unavailable in Knotport. Run it in your own terminal outside the chat.'
  )
}
