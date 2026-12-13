import { execFile } from 'node:child_process'

/** Opens an https Knotport Cloud page in the person's browser from the knotportd that backs their desktop. */
export function openInDefaultBrowser(url: string): Promise<void> {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return Promise.reject(new Error('invalid_browser_url'))
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return Promise.reject(new Error('invalid_browser_url'))
  }
  const href = parsed.toString()
  // rundll32 takes the URL as one argument, so no shell parses it on Windows.
  const [command, args] =
    process.platform === 'darwin'
      ? ['open', [href]]
      : process.platform === 'win32'
        ? ['rundll32.exe', ['url.dll,FileProtocolHandler', href]]
        : ['xdg-open', [href]]
  return new Promise((resolve, reject) => {
    execFile(command, args, { windowsHide: true }, (error) => (error ? reject(error) : resolve()))
  })
}
