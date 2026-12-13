export const SAND_DUNE_LOADING_ASSETS = {
  lightPath: '/loading/dune-light.jpg',
  darkPath: '/loading/dune-dark.jpg',
  lightFile: 'dune-light.jpg',
  darkFile: 'dune-dark.jpg'
} as const

export const DEFAULT_DEV_BUNDLING_SUBTITLE = 'Bundling workspace\u2026'

const VITE_FALLBACK_MARKER = '__vite_is_fallback_page__'
const VITE_BUNDLING_HEADING = 'Bundling in progress'
const HEAD_SCRIPT_TAG_RE = /<script\b[^>]*>[\s\S]*?<\/script>/gi
const MODULE_SCRIPT_TAG_RE = /<script\b[^>]*\btype\s*=\s*["']module["'][^>]*>/i

const THEME_BOOTSTRAP_SCRIPT = `<script>(function(){try{var d=document.documentElement;if(d.classList.contains('dark')||d.classList.contains('light'))return;var raw=localStorage.getItem('knotport.pluginAppTheme.lastApplied');if(raw){var parsed=JSON.parse(raw);if(parsed&&(parsed.base==='dark'||parsed.base==='light')){d.classList.add(parsed.base);return;}}var pref=localStorage.getItem('knotport.themePreference');if(pref==='dark'||pref==='light'){d.classList.add(pref);}}catch(e){}})();</script>`

const SAND_DUNE_CSS = `
    :root {
      --kp-dune-bg: #f6f2ea;
      --kp-dune-title: #241e18;
      --kp-dune-title-shadow: 0 1px 10px rgba(246, 242, 234, 0.72);
      --kp-dune-subtitle: #4d4236;
      --kp-dune-track: rgba(77, 66, 54, 0.14);
      --kp-dune-shimmer: linear-gradient(90deg, rgba(166, 130, 85, 0) 0%, #a68255 34%, #c8a271 68%, rgba(200, 162, 113, 0) 100%);
      --kp-dune-haze: linear-gradient(118deg, rgba(255, 248, 235, 0) 24%, rgba(255, 246, 228, 0.2) 50%, rgba(255, 248, 235, 0) 76%);
    }
    html.dark {
      --kp-dune-bg: #07090e;
      --kp-dune-title: #f5efe6;
      --kp-dune-title-shadow: 0 1px 14px rgba(7, 9, 14, 0.74);
      --kp-dune-subtitle: #cfc4b3;
      --kp-dune-track: rgba(245, 239, 230, 0.15);
      --kp-dune-shimmer: linear-gradient(90deg, rgba(199, 169, 122, 0) 0%, #c7a97a 34%, #f2dfc0 68%, rgba(242, 223, 192, 0) 100%);
      --kp-dune-haze: linear-gradient(118deg, rgba(235, 214, 178, 0) 24%, rgba(235, 214, 178, 0.08) 50%, rgba(235, 214, 178, 0) 76%);
    }
    @media (prefers-color-scheme: dark) {
      html:not(.light) {
        --kp-dune-bg: #07090e;
        --kp-dune-title: #f5efe6;
        --kp-dune-title-shadow: 0 1px 14px rgba(7, 9, 14, 0.74);
        --kp-dune-subtitle: #cfc4b3;
        --kp-dune-track: rgba(245, 239, 230, 0.15);
        --kp-dune-shimmer: linear-gradient(90deg, rgba(199, 169, 122, 0) 0%, #c7a97a 34%, #f2dfc0 68%, rgba(242, 223, 192, 0) 100%);
        --kp-dune-haze: linear-gradient(118deg, rgba(235, 214, 178, 0) 24%, rgba(235, 214, 178, 0.08) 50%, rgba(235, 214, 178, 0) 76%);
      }
    }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background-color: var(--kp-dune-bg);
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .kp-dune-screen {
      position: fixed;
      inset: 0;
      overflow: hidden;
      background-color: var(--kp-dune-bg);
      user-select: none;
      -webkit-user-select: none;
    }
    .kp-dune-drag {
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      height: 38px;
      z-index: 4;
      -webkit-app-region: drag;
    }
    .kp-dune-photo {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: cover;
      object-position: center;
      pointer-events: none;
      transform: scale(1.02);
      will-change: transform;
      animation: kp-dune-drift 18s ease-in-out infinite;
    }
    .kp-dune-photo--dark { display: none; }
    html.dark .kp-dune-photo--light { display: none; }
    html.dark .kp-dune-photo--dark { display: block; }
    @media (prefers-color-scheme: dark) {
      html:not(.light) .kp-dune-photo--light { display: none; }
      html:not(.light) .kp-dune-photo--dark { display: block; }
    }
    .kp-dune-haze {
      position: absolute;
      inset: -24%;
      z-index: 1;
      pointer-events: none;
      background: var(--kp-dune-haze);
      will-change: transform, opacity;
      animation: kp-dune-haze-sweep 7.5s ease-in-out infinite;
    }
    .kp-dune-content {
      position: relative;
      z-index: 2;
      display: flex;
      flex-direction: column;
      align-items: center;
      padding-top: clamp(72px, 16.5vh, 180px);
      text-align: center;
    }
    .kp-dune-title {
      margin: 0;
      font-size: 14px;
      font-weight: 600;
      letter-spacing: -0.01em;
      line-height: 1.3;
      color: var(--kp-dune-title);
      text-shadow: var(--kp-dune-title-shadow);
    }
    .kp-dune-subtitle {
      margin: 4px 0 0;
      font-size: 11.5px;
      font-weight: 400;
      line-height: 1.35;
      color: var(--kp-dune-subtitle);
      opacity: 0.72;
    }
    .kp-dune-track {
      position: relative;
      width: 96px;
      height: 2px;
      margin-top: 14px;
      border-radius: 999px;
      overflow: hidden;
      background-color: var(--kp-dune-track);
    }
    .kp-dune-bar {
      position: absolute;
      top: 0;
      bottom: 0;
      left: 0;
      width: 48%;
      border-radius: 999px;
      background: var(--kp-dune-shimmer);
      will-change: transform;
      animation: kp-dune-shimmer 2.1s cubic-bezier(0.4, 0, 0.2, 1) infinite;
    }
    @keyframes kp-dune-drift {
      0% { transform: scale(1.02) translate3d(0, 0, 0); }
      50% { transform: scale(1.065) translate3d(-0.7%, -0.5%, 0); }
      100% { transform: scale(1.02) translate3d(0, 0, 0); }
    }
    @keyframes kp-dune-haze-sweep {
      0% { transform: translate3d(-26%, -4%, 0); opacity: 0.35; }
      50% { transform: translate3d(26%, 4%, 0); opacity: 0.85; }
      100% { transform: translate3d(-26%, -4%, 0); opacity: 0.35; }
    }
    @keyframes kp-dune-shimmer {
      0% { transform: translate3d(-115%, 0, 0); }
      100% { transform: translate3d(230%, 0, 0); }
    }
    @media (prefers-reduced-motion: reduce) {
      .kp-dune-photo { animation: none; transform: scale(1.02); }
      .kp-dune-haze { animation: none; opacity: 0; }
      .kp-dune-bar { animation: none; left: 26%; transform: none; }
    }`

function escapeHtmlText(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export function isViteBundlingFallbackHtml(html: string): boolean {
  return html.includes(VITE_FALLBACK_MARKER) && html.includes(VITE_BUNDLING_HEADING)
}

export function extractViteFallbackHeadScripts(html: string): string {
  const headMatch = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(html)
  const source = headMatch ? headMatch[1] : html
  const matches = source.match(HEAD_SCRIPT_TAG_RE)
  return matches ? matches.join('\n  ') : ''
}

export type SandDuneLoadingHtmlOptions = {
  headScripts?: string
  subtitle?: string
  lightAssetUrl?: string
  darkAssetUrl?: string
}

export function buildDevBundlingLoadingHtml(options: SandDuneLoadingHtmlOptions = {}): string {
  const headScripts = options.headScripts ?? ''
  const subtitle = escapeHtmlText(options.subtitle ?? DEFAULT_DEV_BUNDLING_SUBTITLE)
  const lightAssetUrl = escapeHtmlText(options.lightAssetUrl ?? SAND_DUNE_LOADING_ASSETS.lightPath)
  const darkAssetUrl = escapeHtmlText(options.darkAssetUrl ?? SAND_DUNE_LOADING_ASSETS.darkPath)
  // Preserve Vite's WebSocket HMR reload script; fall back to meta refresh only if absent.
  const reloadFallbackMeta = MODULE_SCRIPT_TAG_RE.test(headScripts)
    ? ''
    : '\n  <meta http-equiv="refresh" content="1" />'

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Knotport</title>${reloadFallbackMeta}
  ${THEME_BOOTSTRAP_SCRIPT}
  ${headScripts}
  <style>${SAND_DUNE_CSS}
  </style>
</head>
<body>
  <div class="kp-dune-screen" role="status" aria-live="polite" aria-label="Knotport loading">
    <div class="kp-dune-drag" aria-hidden="true"></div>
    <img class="kp-dune-photo kp-dune-photo--light" src="${lightAssetUrl}" alt="" aria-hidden="true" draggable="false" />
    <img class="kp-dune-photo kp-dune-photo--dark" src="${darkAssetUrl}" alt="" aria-hidden="true" draggable="false" />
    <div class="kp-dune-haze" aria-hidden="true"></div>
    <div class="kp-dune-content">
      <div class="kp-dune-title">Knotport</div>
      <div class="kp-dune-subtitle">${subtitle}</div>
      <div class="kp-dune-track" aria-hidden="true"><div class="kp-dune-bar"></div></div>
    </div>
  </div>
</body>
</html>`
}
