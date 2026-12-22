import type { BotToolServer } from '../bot-tools'

const PACKAGE = /^(@[\w.-]+\/)?[\w.-]+(@[\w.^~-]+)?$/u
const baseName = (path: string): string => path.split(/[\\/]/).at(-1) ?? path

/**
 * What a server is, for a list anyone may look over the owner's shoulder at: its origin, or its
 * program and package. A key can sit in any later argument or in a URL's path, so none is shown.
 */
export function mcpServerSafeDetail(server: BotToolServer): string {
  if ('url' in server) {
    return URL.canParse(server.url) ? new URL(server.url).origin : ''
  }
  const program = baseName(server.command)
  const runsPackage = /^(npx|uvx|bunx|pnpx)(\.cmd|\.exe)?$/i.test(program)
  const named = runsPackage
    ? server.args.find((argument) => !argument.startsWith('-') && PACKAGE.test(argument))
    : undefined
  return named ? `${program} ${named}` : program
}
