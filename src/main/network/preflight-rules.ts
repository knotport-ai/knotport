// Text rules preflight runs over every text file, the envelope's own strings and publish metadata:
// credentials, private local paths, and script or embedded content in static HTML.
export type PreflightCategory =
  | 'secret'
  | 'local_path'
  | 'unsafe_html'
  | 'archive'
  | 'size'
  | 'format'

export type PreflightTextRule = {
  readonly category: PreflightCategory
  readonly rule: string
  readonly pattern: RegExp
  readonly message: string
  /** `markup` rules read every text the registry serves as text (HTML, Markdown, plain text, CSV,
   *  JSON); `html` rules read HTML and SVG only. Source code downloads as bytes and skips both. */
  readonly scope?: 'markup' | 'html'
}

export const PREFLIGHT_TEXT_RULES: readonly PreflightTextRule[] = [
  {
    category: 'secret',
    rule: 'knotport-pat',
    pattern: /\bknp_(?:live|test)_[A-Za-z0-9_-]{8,}\b/,
    message: 'A Knotport personal access token (knp_...). Remove it and rotate it.'
  },
  {
    category: 'secret',
    rule: 'knotport-session',
    pattern: /\bknotport_cs_[A-Za-z0-9_-]{8,}\b/,
    message: 'A Knotport session token (knotport_cs_...). Remove it and sign that session out.'
  },
  {
    category: 'secret',
    rule: 'knotport-unlisted-token',
    pattern: /\bkp_res_[A-Za-z0-9_-]{8,}\b/,
    message:
      'A Knotport unlisted link token (kp_res_...). Remove it so the private link stays private.'
  },
  {
    category: 'secret',
    rule: 'private-key-pem',
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
    message: 'A PEM private key block. Never publish private keys.'
  },
  {
    category: 'secret',
    rule: 'provider-secret-key',
    pattern:
      /\b(?:sk_live_[A-Za-z0-9]{10,}|sk_test_[A-Za-z0-9]{10,}|sk-ant-[A-Za-z0-9_-]{10,}|sk-proj-[A-Za-z0-9_-]{10,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|xox[baprs]-[A-Za-z0-9-]{10,}|npm_[A-Za-z0-9]{36})\b/,
    message: 'An API key or cloud credential. Replace it with a placeholder.'
  },
  {
    category: 'secret',
    rule: 'bearer-token',
    pattern: /\bBearer\s+[A-Za-z0-9._~+/-]{24,}=*/,
    message: 'A bearer token in a header. Replace it with a placeholder.'
  },
  {
    category: 'secret',
    rule: 'credential-assignment',
    pattern:
      /\b(?:api[_-]?key|secret[_-]?key|client[_-]?secret|access[_-]?token|auth[_-]?token|password)\b["']?\s*[:=]\s*["']?[A-Za-z0-9_\-+/=]{16,}/i,
    message: 'A credential assigned to a key, password or token field.'
  },
  {
    category: 'secret',
    rule: 'database-dsn-credentials',
    pattern: /\b(?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^:\s/]+:[^@\s/]+@/i,
    message: 'A database connection string with a password in it.'
  },
  {
    category: 'local_path',
    rule: 'macos-home-path',
    pattern: /(?:^|[\s"'`(=:])\/Users\/[A-Za-z0-9._-]+(?:\/|[\s"'`)\]]|$)/,
    message: 'A macOS home folder path (/Users/...). Use a relative path.'
  },
  {
    category: 'local_path',
    rule: 'linux-home-path',
    pattern: /(?:^|[\s"'`(=:])\/(?:home\/[A-Za-z0-9._-]+|root)(?:\/|[\s"'`)\]]|$)/,
    message: 'A Linux home folder path (/home/... or /root). Use a relative path.'
  },
  {
    category: 'local_path',
    rule: 'windows-drive-path',
    pattern: /(?:^|[\s"'`(=:])[A-Za-z]:\\[^\s"'`<>|]+/,
    message: 'A Windows drive path (C:\\...). Use a relative path.'
  },
  {
    category: 'local_path',
    rule: 'file-uri',
    pattern: /\bfile:\/\/[^\s"'`<>]+/i,
    message: 'A local file:// address. Remove it.'
  },
  {
    category: 'unsafe_html',
    rule: 'html-script-tag',
    pattern: /<script\b/i,
    message: 'A <script> tag. Static pages are served without scripts.',
    scope: 'markup'
  },
  {
    category: 'unsafe_html',
    rule: 'html-dangerous-embed',
    pattern: /<(?:iframe|object|embed|base)\b|\bsrcdoc\s*=/i,
    message: 'An <iframe>, <object>, <embed>, <base> or srcdoc. Remove embedded frames.',
    scope: 'markup'
  },
  {
    category: 'unsafe_html',
    rule: 'html-meta-refresh',
    pattern: /<meta[^>]+http-equiv\s*=\s*["']?refresh/i,
    message: 'A meta refresh redirect. Link to the page instead.',
    scope: 'markup'
  },
  {
    category: 'unsafe_html',
    rule: 'script-uri-scheme',
    pattern: /\b(?:javascript|vbscript):/i,
    message: 'A javascript: or vbscript: address. Use an https or relative link.',
    scope: 'markup'
  },
  {
    category: 'unsafe_html',
    rule: 'inline-dom-handler',
    pattern:
      /\bon(?:load|error|click|mouseover|focus|blur|submit|change|input|pointer\w*|key\w*)\s*=/i,
    message: 'An inline event handler attribute. Static pages run no handlers.',
    scope: 'html'
  },
  {
    category: 'unsafe_html',
    rule: 'dangerous-js-sink',
    pattern: /\b(?:document\.cookie|eval\s*\(|new\s+Function\s*\()/,
    message: 'document.cookie, eval() or new Function() in served text.',
    scope: 'markup'
  }
]
