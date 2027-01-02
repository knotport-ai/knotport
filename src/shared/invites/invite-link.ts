// Every written form of an invite, read into one token or short code. Shared so the operating system's
// link handler, a paste and a typed code can never disagree about what counts as an invite.

const TOKEN_PATTERN = /^(?:p_|g_|knotport_gi_)[A-Za-z0-9_-]{32}$/
// The alphabet leaves out characters people misread: 0, O, 1, I, L and U.
const CODE_PATTERN = /^([23456789A-HJKMNP-TV-Z]{4})-?([23456789A-HJKMNP-TV-Z]{4})$/
const HANDLE_PATTERN = /^[a-z0-9][a-z0-9_-]{2,29}$/

const WEB_ORIGIN = 'https://knotport.com'
const WEB_HOSTS: ReadonlySet<string> = new Set(['knotport.com', 'www.knotport.com'])
const CLAIM_HOST = 'allchat.knotport.com'
// Quotes, brackets and sentence marks a chat or mail puts around an address. `_` and `-` can end a token.
const SURROUNDING_MARKS =
  /^[<([{"'\u201c\u2018\u300c\u300e\u300a]+|[>)\]}"'\u201d\u2019\u300d\u300f\u300b.,;:!?\u3002\uff0c\uff1b\uff1a\uff01\uff1f\u3001]+$/g

export type InviteKind = 'personal' | 'group'

/** The longest invite the service reads. */
export const INVITE_TEXT_MAX_LENGTH = 512

/** `invite` is what the service gets: the text as it was written. `key` is the token or code in it, to tell
 *  whether two texts are the same invite. */
export type ReadInvite = { invite: string; key: string }

/** What a person typed or pasted: an invite, or the public profile an old link form leads to. */
export type ParsedInviteInput =
  | ({ kind: 'invite' } & ReadInvite)
  | { kind: 'profile'; handle: string }

export function isInviteToken(value: string): boolean {
  return TOKEN_PATTERN.test(value)
}

export function inviteKindOfToken(token: string): InviteKind {
  return token.startsWith('p_') ? 'personal' : 'group'
}

export function inviteWebUrl(token: string): string {
  return `${WEB_ORIGIN}/invite/${token}`
}

/** The public profile page, which leads only to an ordinary contact request. */
export function publicProfileUrl(handle: string | null | undefined): string | null {
  const clean = handle?.trim().replace(/^@+/, '').toLowerCase() ?? ''
  // An account number is no public address.
  return HANDLE_PATTERN.test(clean) && !/^\d+$/.test(clean) ? `${WEB_ORIGIN}/@${clean}` : null
}

/** `knotport://invite/<token>` or the older `knotport://join/<token>`; null for every other address. */
export function parseInviteDeepLink(value: string): string | null {
  const url = parseUrl(value)
  // Only web addresses get their host lowercased while parsing.
  const host = url?.hostname.toLowerCase()
  if (url?.protocol !== 'knotport:' || (host !== 'invite' && host !== 'join')) {
    return null
  }
  return tokenOfPath(url.pathname, '')
}

/** The token of any invite address: the app's two forms, the website's page or the claim page. */
export function parseInviteAddress(value: string): string | null {
  const url = parseUrl(value)
  if (!url || url.protocol !== 'https:' || url.port || url.username || url.password) {
    return parseInviteDeepLink(value)
  }
  if (WEB_HOSTS.has(url.hostname)) {
    return tokenOfPath(url.pathname, '/invite')
  }
  return url.hostname === CLAIM_HOST ? tokenOfPath(url.pathname, '/claim') : null
}

/** An invite address as it was written, with the token in it. */
export function readInviteAddress(value: string): ReadInvite | null {
  const key = parseInviteAddress(value)
  return key ? readInvite(value, key) : null
}

/** The token or code in an invite, however it was written. */
export function inviteKeyOf(invite: string): string | null {
  const parsed = parseInviteInput(invite)
  return parsed?.kind === 'invite' ? parsed.key : null
}

/** Reads a typed code, a bare token, or an address, also when it sits inside a longer message. */
export function parseInviteInput(text: string): ParsedInviteInput | null {
  const code = CODE_PATTERN.exec(text.replace(/\s+/g, '').toUpperCase())
  if (code) {
    return { kind: 'invite', ...readInvite(text, `${code[1]}-${code[2]}`) }
  }
  const words = text
    .split(/\s+/)
    .map((word) => word.replace(SURROUNDING_MARKS, ''))
    .filter(Boolean)
  for (const word of words) {
    // People also copy an address without its `https://`.
    const key = isInviteToken(word)
      ? word
      : (parseInviteAddress(word) ?? parseInviteAddress(`https://${word}`))
    if (key) {
      return { kind: 'invite', ...readInvite(word, key) }
    }
  }
  for (const word of words) {
    const handle = profileHandleOf(word)
    if (handle) {
      return { kind: 'profile', handle }
    }
  }
  return null
}

/** `https://knotport.com/@<handle>`, and the older `/invite/<handle>` that redirects to it. */
function profileHandleOf(value: string): string | null {
  const url = parseUrl(value)
  if (url?.protocol !== 'https:' || !WEB_HOSTS.has(url.hostname)) {
    return null
  }
  const handle = /^\/(?:@|invite\/@?)([^/]+)\/?$/.exec(url.pathname)?.[1]?.toLowerCase()
  return handle && HANDLE_PATTERN.test(handle) ? handle : null
}

function readInvite(text: string, key: string): ReadInvite {
  const invite = text.trim()
  if (invite.length <= INVITE_TEXT_MAX_LENGTH) {
    return { invite, key }
  }
  // The service refuses a longer text, such as an address with a tracking query, so send its plain form.
  return { invite: isInviteToken(key) ? inviteWebUrl(key) : key, key }
}

function tokenOfPath(pathname: string, prefix: string): string | null {
  if (!pathname.startsWith(`${prefix}/`)) {
    return null
  }
  const token = pathname.slice(prefix.length + 1).replace(/\/$/, '')
  return isInviteToken(token) ? token : null
}

function parseUrl(value: string): URL | null {
  try {
    return new URL(value.trim())
  } catch {
    return null
  }
}
