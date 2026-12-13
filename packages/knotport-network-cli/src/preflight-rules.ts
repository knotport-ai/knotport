import type { PreflightFinding } from './types.js'

export const ALLOWED_EXTENSION_MIME: Readonly<Record<string, string>> = {
  '.html': 'text/html',
  '.htm': 'text/html',
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.txt': 'text/plain',
  '.json': 'application/json',
  '.css': 'text/css'
}

export type ScanRule = {
  category: PreflightFinding['category']
  rule: string
  pattern: RegExp
  message: string
  remediation: string
  htmlOnly?: boolean
}

export const SCAN_RULES: readonly ScanRule[] = [
  {
    category: 'secret',
    rule: 'knotport-pat',
    pattern: /\bknp_(?:live|test)_[A-Za-z0-9_-]{8,}\b/,
    message: 'Detected a Knotport Personal Access Token (knp_...).',
    remediation: 'Remove the token before publishing and rotate it if exposed.'
  },
  {
    category: 'secret',
    rule: 'knotport-session',
    pattern: /\bknotport_cs_[A-Za-z0-9_-]{8,}\b/,
    message: 'Detected a Knotport session token (knotport_cs_...).',
    remediation: 'Remove the session token and sign out/rotate the session.'
  },
  {
    category: 'secret',
    rule: 'knotport-unlisted-token',
    pattern: /\bkp_res_[A-Za-z0-9_-]{8,}\b/,
    message: 'Detected a Knotport unlisted capability token (kp_res_...).',
    remediation: 'Remove the unlisted token so private links are not leaked.'
  },
  {
    category: 'secret',
    rule: 'private-key-pem',
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
    message: 'Detected a PEM private key block.',
    remediation: 'Never publish private keys; remove the PEM block immediately.'
  },
  {
    category: 'secret',
    rule: 'provider-secret-key',
    pattern:
      /\b(?:sk_live_[A-Za-z0-9]{10,}|sk_test_[A-Za-z0-9]{10,}|sk-ant-[A-Za-z0-9_-]{10,}|sk-proj-[A-Za-z0-9_-]{10,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,})\b/,
    message: 'Detected an API key or cloud credential.',
    remediation: 'Strip credentials and replace them with placeholders before publishing.'
  },
  {
    category: 'secret',
    rule: 'database-dsn-credentials',
    pattern: /\b(?:postgres|postgresql|mysql|mongodb|redis):\/\/[^:\s/]+:[^@\s/]+@/i,
    message: 'Detected a database connection string with embedded credentials.',
    remediation: 'Remove credentials from connection strings before publishing.'
  },
  {
    category: 'local_path',
    rule: 'macos-home-path',
    pattern: /(?:^|[\s"'`(=:])\/Users\/[A-Za-z0-9._-]+(?:\/|[\s"'`)\]]|$)/,
    message: 'Detected a macOS local user path (/Users/...).',
    remediation: 'Replace local filesystem paths with relative paths or placeholders.'
  },
  {
    category: 'local_path',
    rule: 'linux-home-path',
    pattern: /(?:^|[\s"'`(=:])\/home\/[A-Za-z0-9._-]+(?:\/|[\s"'`)\]]|$)/,
    message: 'Detected a Linux local user path (/home/...).',
    remediation: 'Replace local filesystem paths with relative paths or placeholders.'
  },
  {
    category: 'local_path',
    rule: 'windows-drive-path',
    pattern: /(?:^|[\s"'`(=:])[A-Za-z]:\\[^\s"'`<>|]+/,
    message: 'Detected a Windows local filesystem path (e.g. C:\\...).',
    remediation: 'Replace Windows absolute paths with relative paths or placeholders.'
  },
  {
    category: 'local_path',
    rule: 'file-uri',
    pattern: /\bfile:\/\/[^\s"'`<>]+/i,
    message: 'Detected a local file:// URI.',
    remediation: 'Remove local file:// references before publishing.'
  },
  {
    category: 'unsafe_html',
    rule: 'html-script-tag',
    pattern: /<script\b/i,
    message: 'Detected an active <script> tag.',
    remediation:
      'Static snapshots run under a strict script-free CSP sandbox; remove <script> tags.'
  },
  {
    category: 'unsafe_html',
    rule: 'html-dangerous-embed',
    pattern: /<(?:iframe|object|embed)\b/i,
    message: 'Detected a disallowed embedded element (<iframe>, <object>, or <embed>).',
    remediation: 'Remove embedded frame/object tags from static snapshots.'
  },
  {
    category: 'unsafe_html',
    rule: 'script-uri-scheme',
    pattern: /\b(?:javascript|vbscript):/i,
    message: 'Detected a javascript: or vbscript: URI.',
    remediation: 'Replace script URIs with safe HTTPS or relative links.'
  },
  {
    category: 'unsafe_html',
    rule: 'inline-dom-handler',
    pattern: /\bon(?:load|error|click|mouseover|focus|blur|submit|change|input)\s*=/i,
    message: 'Detected an inline DOM event handler attribute.',
    remediation: 'Remove inline event handlers from static HTML snapshots.',
    htmlOnly: true
  },
  {
    category: 'unsafe_html',
    rule: 'dangerous-js-sink',
    pattern: /\b(?:document\.cookie|eval\s*\()/,
    message: 'Detected a disallowed script sink (document.cookie or eval()).',
    remediation: 'Remove dynamic script execution or cookie access patterns.',
    htmlOnly: true
  }
]
