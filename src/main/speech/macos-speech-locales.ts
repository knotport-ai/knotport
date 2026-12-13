// Locale normalization and bilingual auto-detection argument helpers for macOS native Speech.

const LOCALE_SHORT_MAP: Record<string, string> = {
  zh: 'zh-CN',
  'zh-hans': 'zh-CN',
  'zh-cn': 'zh-CN',
  'zh-hant': 'zh-TW',
  'zh-tw': 'zh-TW',
  'zh-hk': 'zh-HK',
  en: 'en-US',
  ja: 'ja-JP',
  ko: 'ko-KR'
}

const DEFAULT_BILINGUAL_AUTO_HINTS = ['en-US', 'zh-CN'] as const

export function normalizeMacosSpeechLocale(locale: string | undefined): string | undefined {
  const raw = locale?.trim()
  if (!raw || raw.toLowerCase() === 'auto') {
    return undefined
  }
  const normalized = raw.replace(/_/g, '-')
  return LOCALE_SHORT_MAP[normalized.toLowerCase()] ?? normalized
}

export function buildMacosAutoLocaleArg(hints: readonly (string | undefined)[] = []): string {
  const ordered: string[] = []
  const seenLangs = new Set<string>()
  const pushUnique = (raw: string | undefined): void => {
    const normalized = normalizeMacosSpeechLocale(raw)
    if (!normalized) {
      return
    }
    const primary = normalized.toLowerCase().split('-')[0] ?? ''
    if (!primary || seenLangs.has(primary)) {
      return
    }
    seenLangs.add(primary)
    ordered.push(normalized)
  }
  for (const hint of hints) {
    pushUnique(hint)
  }
  for (const fallback of DEFAULT_BILINGUAL_AUTO_HINTS) {
    pushUnique(fallback)
  }
  return ordered.length > 0 ? `auto:${ordered.join(',')}` : 'auto'
}

export function resolveMacosSpeechLocaleArg(
  locale: string | undefined,
  autoHints?: readonly (string | undefined)[]
): string {
  const raw = locale?.trim()
  if (!raw || raw.toLowerCase() === 'auto') {
    return buildMacosAutoLocaleArg(autoHints)
  }
  if (raw.toLowerCase().startsWith('auto:')) {
    const parsedHints = raw
      .slice(5)
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
    return buildMacosAutoLocaleArg([...parsedHints, ...(autoHints ?? [])])
  }
  return normalizeMacosSpeechLocale(raw) ?? buildMacosAutoLocaleArg(autoHints)
}

export function audioExtensionForMimeType(mimeType: string | undefined): string {
  const lower = (mimeType ?? '').toLowerCase()
  return lower.includes('mp4') || lower.includes('m4a') || lower.includes('aac')
    ? '.m4a'
    : lower.includes('caf')
      ? '.caf'
      : lower.includes('aiff') || lower.includes('aif')
        ? '.aiff'
        : '.wav'
}
