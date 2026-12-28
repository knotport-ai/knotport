// A `draft` fence holds words meant to be sent somewhere else: a mail, a message, a post. Chat draws
// it as prose with its own Copy button; anywhere else it is a code block that reads the same.
const LANGUAGES = new Set(['draft', 'email'])

export function isDraftFenceLanguage(language: string | undefined): boolean {
  return language !== undefined && LANGUAGES.has(language.toLowerCase())
}
