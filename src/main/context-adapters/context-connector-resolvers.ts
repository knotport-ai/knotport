import { resolveGoogleConnect } from '../google/google-connect-slot'
import { resolveGoogleClient } from '../google/google-credential-store'

export async function defaultIsGoogleOAuthConfigured(): Promise<boolean> {
  try {
    return Boolean(await resolveGoogleClient())
  } catch {
    return false
  }
}

export async function defaultStartGoogleOAuth(): Promise<{
  flowId: string
  authorizeUrl?: string
} | null> {
  const connect = await resolveGoogleConnect()
  if (!connect || !(await connect.client())) {
    return null
  }
  const signIn = await connect.startSignIn('context-adapters:gmail', {
    services: ['gmail'],
    openBrowser: true
  })
  return {
    flowId: signIn.flowId,
    ...(signIn.prompt?.authorizeUrl ? { authorizeUrl: signIn.prompt.authorizeUrl } : {})
  }
}
