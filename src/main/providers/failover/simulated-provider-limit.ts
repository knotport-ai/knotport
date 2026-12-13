// Verification only, off unless KNOTPORT_DEBUG_SIMULATE_PROVIDER_LIMIT is set, e.g.
// "antigravity:quota,codex:throttle,claude:quota@2": the named agent refuses a chat's send with its own
// limit words (the Nth send of the chat, 1 by default; throttling refuses three in a row), so failover
// can be shown end to end in a packaged build. Each chat is simulated once, on the agent it began with.

type SimulatedLimit = { kind: 'quota' | 'throttle'; at: number }

const LIMIT_WORDS: Record<string, Record<SimulatedLimit['kind'], string>> = {
  claude: {
    quota: "You've hit your weekly limit · resets 3pm",
    throttle: 'API Error: 429 Too Many Requests (rate_limit_error)'
  },
  codex: {
    quota: "You've hit your usage limit. Upgrade to Pro or try again in 3 days 4 hours.",
    throttle:
      'stream disconnected before completion: exceeded retry limit, last status: 429 Too Many Requests'
  },
  antigravity: {
    quota:
      'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 93h42m0s.',
    throttle: 'RESOURCE_EXHAUSTED (code 429): Resource has been exhausted (e.g. check quota).'
  },
  gemini: {
    quota:
      "Quota exceeded for quota metric 'Gemini 2.5 Pro Requests' and limit 'Gemini 2.5 Pro Requests per day per user per tier'",
    throttle: "Quota exceeded for quota metric 'Generate Content API requests per minute'"
  }
}

const THROTTLE_REFUSALS = 3

function parse(value: string | undefined): Map<string, SimulatedLimit> {
  const limits = new Map<string, SimulatedLimit>()
  for (const entry of (value ?? '').split(',')) {
    const match = /^\s*([\w-]+):(quota|throttle)(?:@(\d+))?\s*$/.exec(entry)
    if (match && LIMIT_WORDS[match[1]]) {
      const kind = match[2] === 'quota' ? 'quota' : 'throttle'
      limits.set(match[1], { kind, at: Math.max(1, Number(match[3] ?? 1)) })
    }
  }
  return limits
}

const configured = parse(process.env.KNOTPORT_DEBUG_SIMULATE_PROVIDER_LIMIT)
const chats = new Map<string, { agent: string; sends: number }>()

/** The limit words this send is refused with, or null (always, unless the variable is set). */
export function simulatedProviderLimitRefusal(
  sessionId: string,
  agent: string | undefined
): string | null {
  if (configured.size === 0 || !agent) {
    return null
  }
  let chat = chats.get(sessionId)
  if (!chat) {
    chat = { agent, sends: 0 }
    chats.set(sessionId, chat)
  }
  const limit = configured.get(chat.agent)
  if (!limit || chat.agent !== agent) {
    return null
  }
  chat.sends += 1
  const last = limit.at + (limit.kind === 'throttle' ? THROTTLE_REFUSALS - 1 : 0)
  return chat.sends >= limit.at && chat.sends <= last ? LIMIT_WORDS[agent][limit.kind] : null
}
