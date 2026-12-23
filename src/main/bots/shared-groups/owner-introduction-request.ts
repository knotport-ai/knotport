// Whether the owner's own words ask the Bot to introduce them. Anything unclear is not a request, so the
// owner's profile stays out of the turn.

/** Copied words are someone else's request, or an example: never the owner's own. */
const QUOTED =
  /^\s*>.*$|```[\s\S]*?(?:```|$)|`[^`\n]*`|"[^"\n]*"|“[^”\n]*”|「[^」\n]*」|『[^』\n]*』|«[^»\n]*»/gm
const CLAUSE_BREAK = /[.!?,;:\n。！？，；：、]+/

const RECIPIENT = String.raw`(?:him|her|them|everyone|everybody|this person|my (?:friend|colleague|contact)s?)`
const TOWARD_RECIPIENT = String.raw`(?:\s+to\s+${RECIPIENT})?(?:\s+(?:here|please|briefly|quickly|first|now|properly|in\s+.+))*`

const REQUESTS: readonly RegExp[] = [
  new RegExp(
    String.raw`\bintroduce\s+(?:me|your owner)${TOWARD_RECIPIENT}(?:\s+(?:as|and)\s.+)?$`,
    'i'
  ),
  /\bhelp me introduce myself\b/i,
  new RegExp(
    String.raw`\btell\s+${RECIPIENT}\s+(?:(?:a (?:bit|little)|more|something|briefly)\s+)?about\s+(?:me|myself|your owner)$`,
    'i'
  ),
  new RegExp(String.raw`\b(?:tell|show)\s+${RECIPIENT}\s+who\s+(?:i am|your owner is)$`, 'i'),
  /\b(?:write|give|share|post|send|make|do)\b.{0,40}\b(?:intro|introduction|bio)\s+(?:of|for|about)\s+(?:me|myself|your owner)\b/i,
  /\bwho(?:\s+am i|(?:\s+is|'s) your owner|\s+owns you)$/i,
  /介[绍紹](?:一下|下)?(?:我(?:自己|本人)?|你的?主人)(?:给|給|吧|呗|吗|嗎|好吗|好嗎|一下|$)/,
  /把我介[绍紹](?:给|給|一下)/,
  /[帮幫替代]我.{0,10}自我介[绍紹]/,
  /(?:[谁誰]是你的?主人|你的?主人是[谁誰]|我是[谁誰])/,
  /(?:私|僕|俺|わたし)(?:のこと)?を(?:\S{0,8}に)?(?:簡単に)?紹介/,
  /(?:저를|나를|제\s?소개를|내\s?소개를).{0,12}(?:소개|해\s?줘|해\s?주세요)/,
  /(?:^|\s)pres[eé]ntame(?:\s+a\s+(?:él|ella|ellos|ellas|todos))?$/i,
  /(?:^|\s)présente[- ]moi(?:\s+à\s+(?:lui|elle|eux|tous))?$/i,
  /(?:^|\s)stell(?:e)?\s+mich\s+(?:ihm|ihr|ihnen|allen|kurz|bitte|vor)\b.*$/i,
  /(?:^|\s)(?:me apresente|apresente-me)(?:\s+(?:a|para)\s+(?:ele|ela|eles|elas|todos))?$/i,
  /(?:^|\s)представь\s+меня(?:\s+(?:ему|ей|им|всем))?$/i,
  /(?:^|\s)beni\s+(?:ona|onlara|herkese)?\s*tanıt$/i
]

/** The clause refuses, asks how, or tells what someone else did: not a request to do it now. */
const NOT_A_REQUEST =
  /\b(?:don't|do not|never|not|without|stop|how|why|when|did|does|if|should i)\b|不要|不用|不必|不需要|[别別](?!人)|勿|无需|無需|怎么|怎麼|怎样|怎樣|如何|为什么|為什麼|什么时候|是否|如果|しないで|どうやって|하지\s?마|어떻게|(?:^|\s)(?:no|cómo|ne|pas|comment|nicht|wie|não|como|не|как|nasıl)\s/i

/** Reads the recipient's own name, or its first word, as the pronoun the patterns know. */
function withRecipientAsPronoun(text: string, recipientName: string | null | undefined): string {
  const full = recipientName?.trim() ?? ''
  const names = [full, full.split(/\s+/)[0] ?? ''].filter((name) => name.length > 1)
  return names.reduce((current, name) => {
    const literal = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return current.replace(
      new RegExp(String.raw`(?<![\p{L}\p{N}])@?${literal}(?![\p{L}\p{N}])`, 'giu'),
      'them'
    )
  }, text)
}

export function isOwnerIntroductionRequest(text: string, recipientName?: string | null): boolean {
  return withRecipientAsPronoun(text.replace(/[‘’]/g, "'").replace(QUOTED, '\n'), recipientName)
    .split(CLAUSE_BREAK)
    .map((clause) => clause.trim())
    .some((clause) => !NOT_A_REQUEST.test(clause) && REQUESTS.some((ask) => ask.test(clause)))
}
