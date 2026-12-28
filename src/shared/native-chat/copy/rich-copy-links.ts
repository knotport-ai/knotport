const WEB_ADDRESS = /^https?:\/\/[^\s]+$/i
const MAIL_ADDRESS = /^mailto:[^\s]+$/i

/** An address that means the same on any computer, or null: paths and app links stay here. */
export function portableLinkHref(href: string | null | undefined): string | null {
  const address = href?.trim() ?? ''
  return WEB_ADDRESS.test(address) || MAIL_ADDRESS.test(address) ? address : null
}

export function portableImageSrc(src: string | null | undefined): string | null {
  const address = src?.trim() ?? ''
  return WEB_ADDRESS.test(address) ? address : null
}
