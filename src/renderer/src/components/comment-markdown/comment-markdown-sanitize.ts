import { defaultUrlTransform, type Options as MarkdownOptions } from 'react-markdown'

export function isTrustedCompactImageSrc(src: string | undefined): src is string {
  if (!src) {
    return false
  }
  const normalized = src.trim().toLowerCase()
  return (
    normalized.startsWith('blob:') || /^data:image\/(?:png|jpe?g|gif|webp);base64,/.test(normalized)
  )
}

type UrlTransform = NonNullable<MarkdownOptions['urlTransform']>

export const commentMarkdownUrlTransform: UrlTransform = (value, key, node) => {
  if (key === 'src' && node?.tagName === 'img' && isTrustedCompactImageSrc(value)) {
    return value
  }
  return defaultUrlTransform(value)
}
