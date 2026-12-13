import type { ConnectCurrentKnotportProfileResult } from '../../../shared/knotport-profiles/knotport-profiles'

export const KNOTPORT_CLOUD_CALLBACK_RESPONSE_HEADERS = {
  'cache-control': 'no-store',
  'content-security-policy':
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'content-type': 'text/html; charset=utf-8',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff'
} as const

// The standalone loopback callback mirrors renderer tokens without loading external assets.
const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

const CROSS_MARK = '<path d="M18 6 6 18"></path><path d="m6 6 12 12"></path>'

function pageStart(title: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="dark">
    <title>${escapeHtml(title)}</title>
    <style>
      :root {
        --sand-ink: #f7f2eb;
        --sand-muted: rgba(240, 229, 214, 0.72);
        --sand-glass: rgba(22, 16, 12, 0.54);
        --sand-ring: rgba(255, 240, 220, 0.10);
        --success: #86efac;
        --success-bg: rgba(134, 239, 172, 0.14);
        --failed: #fca5a5;
        --failed-bg: rgba(252, 165, 165, 0.14);
      }
      * { box-sizing: border-box; }
      body {
        min-height: 100vh;
        margin: 0;
        display: grid;
        place-items: center;
        position: relative;
        overflow: hidden;
        background:
          radial-gradient(110% 80% at 50% 18%, rgba(196, 146, 98, 0.34) 0%, rgba(120, 82, 48, 0.16) 42%, transparent 72%),
          radial-gradient(90% 60% at 78% 82%, rgba(164, 114, 70, 0.28) 0%, transparent 65%),
          radial-gradient(85% 55% at 18% 88%, rgba(92, 62, 38, 0.34) 0%, transparent 65%),
          linear-gradient(180deg, #16110d 0%, #241a13 46%, #332419 76%, #1d150f 100%);
        color: var(--sand-ink);
        font-family: "Geist", -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif;
        -webkit-font-smoothing: antialiased;
      }
      body::before,
      body::after {
        content: "";
        position: fixed;
        inset: auto -15% -18% -15%;
        height: 46vh;
        border-radius: 50% 50% 0 0 / 100% 100% 0 0;
        pointer-events: none;
      }
      body::before {
        background: linear-gradient(180deg, rgba(168, 121, 78, 0.20) 0%, rgba(42, 29, 20, 0.55) 100%);
        transform: translateX(-8%) rotate(-2deg);
      }
      body::after {
        inset: auto -10% -24% -20%;
        height: 40vh;
        background: linear-gradient(180deg, rgba(132, 92, 58, 0.24) 0%, rgba(20, 14, 10, 0.72) 100%);
        transform: translateX(10%) rotate(1.5deg);
      }
      main {
        position: relative;
        z-index: 1;
        width: min(420px, calc(100% - 40px));
        padding: 40px 32px 36px;
        text-align: center;
        border-radius: 22px;
        background: var(--sand-glass);
        backdrop-filter: blur(28px);
        -webkit-backdrop-filter: blur(28px);
        box-shadow: 0 24px 64px rgba(0, 0, 0, 0.44), inset 0 1px 0 var(--sand-ring);
      }
      .wordmark {
        margin: 0 0 26px;
        font-family: "Marcellus", Georgia, "Times New Roman", serif;
        font-size: 13px;
        font-weight: 400;
        letter-spacing: 0.30em;
        text-transform: uppercase;
        color: rgba(247, 242, 235, 0.84);
      }
      .mark {
        width: 44px;
        height: 44px;
        margin: 0 auto 18px;
        display: grid;
        place-items: center;
        border-radius: 999px;
        background: rgba(255, 244, 230, 0.08);
      }
      .mark.success { color: var(--success); background: var(--success-bg); }
      .mark.failed { color: var(--failed); background: var(--failed-bg); }
      .mark.waiting {
        border: 1.5px solid rgba(255, 244, 230, 0.16);
        border-top-color: var(--sand-ink);
        animation: spin 0.9s linear infinite;
      }
      @keyframes spin { to { transform: rotate(360deg); } }
      @media (prefers-reduced-motion: reduce) { .mark.waiting { animation: none; } }
      .mark svg { width: 20px; height: 20px; }
      h1 {
        margin: 0;
        font-size: 22px;
        font-weight: 500;
        line-height: 1.25;
        letter-spacing: -0.02em;
        color: var(--sand-ink);
      }
      p {
        margin: 10px 0 0;
        color: var(--sand-muted);
        font-size: 14px;
        line-height: 1.55;
      }
    </style>
  </head>
  <body>
`
}

function pageMain(
  heading: string,
  line: string | null,
  mark: 'success' | 'failed' | 'waiting' | 'neutral',
  className = ''
): string {
  const showMark = mark === 'waiting' || mark === 'failed'
  const icon =
    mark === 'failed'
      ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${CROSS_MARK}</svg>`
      : ''
  const markHtml = showMark
    ? `\n      <div class="mark ${mark}" aria-hidden="true">${icon}</div>`
    : ''
  return `    <main${className ? ` class="${className}"` : ''}>
      <div class="wordmark">KNOTPORT</div>${markHtml}
      <h1>${escapeHtml(heading)}</h1>
${line === null ? '' : `      <p>${escapeHtml(line)}</p>\n`}    </main>
`
}

const PAGE_END = `  </body>
</html>`

/** A whole page with one heading; `heading` is escaped, though it should be a fixed string of ours. */
export function knotportCallbackSuccessPage(
  heading: string,
  line = 'You can close this tab and return to the app.'
): string {
  return `${pageStart(heading)}${pageMain(heading, line, 'success')}${PAGE_END}`
}

/**
 * A page sent in two parts: the neutral first part as soon as the browser is back, and the outcome
 * once the work it waits on is done, which hides the first part (no script runs on these pages).
 */
export const knotportCallbackReceivedPage = (): string =>
  `${pageStart('Knotport')}${pageMain('Finishing sign-in…', null, 'waiting', 'received')}`

/** `ok: null` is no outcome yet, e.g. the tab stopped waiting while Knotport still finishes. */
export function knotportCallbackOutcome(outcome: {
  ok: boolean | null
  heading: string
  line: string
}): string {
  const mark = outcome.ok === null ? 'neutral' : outcome.ok ? 'success' : 'failed'
  return `    <style>.received { display: none; }</style>
${pageMain(outcome.heading, outcome.line, mark)}${PAGE_END}`
}

export type KnotportCloudCallbackOutcome =
  | { status: 'connected' }
  | { status: 'cancelled' }
  | { status: 'failed'; error: string }

/** A connect that ended signed in (even through a newer tab) shows success; any other end but a failure is neutral. */
export function knotportCloudCallbackOutcomeOf(
  result: ConnectCurrentKnotportProfileResult
): KnotportCloudCallbackOutcome {
  if (result.status === 'failed') {
    return { status: 'failed', error: result.error }
  }
  return { status: result.auth.state === 'connected' ? 'connected' : 'cancelled' }
}

/** How a Knotport sign-in tab ends once the app has exchanged (or failed to exchange) its code. */
export function knotportCloudCallbackOutcome(outcome: KnotportCloudCallbackOutcome): string {
  if (outcome.status === 'connected') {
    return knotportCallbackOutcome({
      ok: true,
      heading: 'Signed in to Knotport',
      line: 'You can close this tab and return to the app.'
    })
  }
  if (outcome.status === 'cancelled') {
    return knotportCallbackOutcome({
      ok: null,
      heading: 'Knotport sign-in was cancelled',
      line: 'Knotport stopped waiting for this sign-in. Return to Knotport to sign in again.'
    })
  }
  return knotportCallbackOutcome({
    ok: false,
    heading: 'Knotport could not finish signing in',
    line: `Return to Knotport and try again. (${outcome.error})`
  })
}
