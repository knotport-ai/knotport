// Only a single plain address may cross the shell boundary. Never pass headers,
// attachments, percent escapes, or additional recipients to an OS mail client.
export function isPlainMailto(href: string): boolean {
  return /^mailto:[a-z0-9][a-z0-9._+-]*@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(href)
}
