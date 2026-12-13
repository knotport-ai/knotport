import type { GlobalSettings } from '../../settings/global-settings-types'

/** Which login-shell variables a structured native chat child inherits. */
export type NativeChatShellEnvironmentPolicy = {
  inheritAll: boolean
  names: readonly string[]
}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

/** Non-secret host/toolchain variables safe to pass to agent processes by default. */
export const SAFE_INHERITED_ENV_ALLOWLIST: readonly string[] = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'LANG',
  'TERM',
  'COLORTERM',
  'TMPDIR',
  'TMP',
  'TEMP',
  'TZ',
  'EDITOR',
  'VISUAL',
  'PAGER',
  'NO_COLOR',
  'FORCE_COLOR',
  'CLICOLOR',
  'CLICOLOR_FORCE',
  // Windows runtime essentials
  'SYSTEMROOT',
  'WINDIR',
  'COMSPEC',
  'PATHEXT',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'PROGRAMDATA',
  'PROGRAMFILES',
  'PROGRAMFILES(X86)',
  'COMMONPROGRAMFILES',
  'COMMONPROGRAMFILES(X86)',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE',
  'OS',
  'COMPUTERNAME',
  'USERNAME',
  'USERDOMAIN',
  'PSMODULEPATH',
  // Homebrew / Node / Rust / Python / Go / Java / Ruby toolchain paths
  'HOMEBREW_PREFIX',
  'HOMEBREW_CELLAR',
  'HOMEBREW_REPOSITORY',
  'HOMEBREW_XDG_CONFIG_HOME',
  'HOMEBREW_NO_AUTO_UPDATE',
  'NODE_PATH',
  'NODE_EXTRA_CA_CERTS',
  'NVM_DIR',
  'NVM_BIN',
  'FNM_DIR',
  'FNM_MULTISHELL_PATH',
  'VOLTA_HOME',
  'PNPM_HOME',
  'BUN_INSTALL',
  'DENO_INSTALL',
  'COREPACK_HOME',
  'NPM_CONFIG_PREFIX',
  'NPM_CONFIG_STORE_DIR',
  'NPM_CONFIG_GLOBAL_DIR',
  'YARN_GLOBAL_FOLDER',
  'CARGO_HOME',
  'RUSTUP_HOME',
  'RUSTUP_TOOLCHAIN',
  'VIRTUAL_ENV',
  'PYENV_ROOT',
  'UV_CACHE_DIR',
  'UV_PYTHON_INSTALL_DIR',
  'UV_PYTHON_BIN_DIR',
  'UV_TOOL_DIR',
  'UV_TOOL_BIN_DIR',
  'PIPX_HOME',
  'PIPX_BIN_DIR',
  'PIPX_MAN_DIR',
  'POETRY_HOME',
  'CONDA_PREFIX',
  'CONDA_DEFAULT_ENV',
  'PYTHONPATH',
  'GOPATH',
  'GOROOT',
  'GOBIN',
  'JAVA_HOME',
  'ANDROID_HOME',
  'ANDROID_SDK_ROOT',
  'RBENV_ROOT',
  'ASDF_DIR',
  'ASDF_DATA_DIR',
  'MISE_DATA_DIR',
  'MISE_CONFIG_DIR',
  'MISE_CACHE_DIR',
  'SDKMAN_DIR',
  'CC',
  'CXX',
  'CFLAGS',
  'CXXFLAGS',
  'LDFLAGS',
  'PKG_CONFIG_PATH',
  'CMAKE_PREFIX_PATH',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'ALL_PROXY',
  'http_proxy',
  'https_proxy',
  'no_proxy',
  'all_proxy',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'REQUESTS_CA_BUNDLE',
  'CURL_CA_BUNDLE',
  'KNOTPORT_CLI_COMMAND',
  'KNOTPORT_CLOUD_API_URL',
  'KNOTPORT_USER_DATA_PATH',
  'KNOTPORT_PNPM_GLOBAL_VIRTUAL_STORE',
  'KNOTPORT_BACKGROUND_LAUNCH'
]

export const SAFE_INHERITED_ENV_PREFIXES: readonly string[] = ['LC_', 'XDG_']

/** High-risk credential and agent-socket variables stripped from inherited process env unless explicitly granted. */
export const SENSITIVE_INHERITED_ENV_KEYS: readonly string[] = [
  'SSH_AUTH_SOCK',
  'SSH_AGENT_PID',
  'GH_TOKEN',
  'GITHUB_TOKEN',
  'GH_ENTERPRISE_TOKEN',
  'GITHUB_ENTERPRISE_TOKEN',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'AWS_SECURITY_TOKEN',
  'AWS_BEARER_TOKEN_BEDROCK',
  'DATABASE_URL',
  'DIRECT_URL',
  'POSTGRES_URL',
  'MYSQL_URL',
  'REDIS_URL',
  'MONGODB_URI',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'XAI_API_KEY',
  'GROQ_API_KEY',
  'OPENROUTER_API_KEY',
  'MISTRAL_API_KEY',
  'DEEPSEEK_API_KEY',
  'PERPLEXITY_API_KEY',
  'COHERE_API_KEY',
  'STRIPE_API_KEY',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'NPM_TOKEN',
  'NODE_AUTH_TOKEN',
  'PYPI_API_TOKEN',
  'TWINE_PASSWORD',
  'CARGO_REGISTRY_TOKEN',
  'SLACK_BOT_TOKEN',
  'SLACK_USER_TOKEN',
  'LINEAR_API_KEY',
  'VERCEL_TOKEN',
  'CLOUDFLARE_API_TOKEN',
  'DOCKER_PASSWORD',
  'HF_TOKEN',
  'HUGGING_FACE_HUB_TOKEN'
]

const SENSITIVE_INHERITED_ENV_PREFIXES: readonly string[] = ['STRIPE_', 'AWS_SECRET', 'AWS_SESSION']
const SENSITIVE_INHERITED_ENV_PATTERNS: readonly RegExp[] = [
  /(?:^|_)(?:API_KEY|ACCESS_KEY|SECRET_KEY|AUTH_TOKEN|ACCESS_TOKEN|PRIVATE_KEY|WEBHOOK_SECRET|PASSWORD|PASSWD|CREDENTIAL|CREDENTIALS)$/i,
  /^DATABASE_URL$/i
]

const SAFE_ALLOWLIST_EXACT = new Set(SAFE_INHERITED_ENV_ALLOWLIST)
const SAFE_ALLOWLIST_UPPER = new Set(SAFE_INHERITED_ENV_ALLOWLIST.map((key) => key.toUpperCase()))
const SENSITIVE_EXACT_UPPER = new Set(SENSITIVE_INHERITED_ENV_KEYS.map((key) => key.toUpperCase()))

/** Whether `name` is in the default safe allowlist for spawned agent/bot processes. */
export function isSafeInheritedEnvVar(
  name: string,
  platform: NodeJS.Platform = process.platform
): boolean {
  if (platform === 'win32') {
    const upper = name.toUpperCase()
    return (
      SAFE_ALLOWLIST_UPPER.has(upper) ||
      SAFE_INHERITED_ENV_PREFIXES.some((prefix) => upper.startsWith(prefix))
    )
  }
  return (
    SAFE_ALLOWLIST_EXACT.has(name) ||
    SAFE_INHERITED_ENV_PREFIXES.some((prefix) => name.startsWith(prefix))
  )
}

/** Whether `name` is a known secret/token/socket variable that must never leak silently from process.env. */
export function isSensitiveInheritedEnvVar(name: string): boolean {
  const upper = name.toUpperCase()
  if (SENSITIVE_EXACT_UPPER.has(upper)) {
    return true
  }
  if (SENSITIVE_INHERITED_ENV_PREFIXES.some((prefix) => upper.startsWith(prefix))) {
    return true
  }
  return SENSITIVE_INHERITED_ENV_PATTERNS.some((pattern) => pattern.test(name))
}

/** One whole variable name, as a shell would accept it; the only rule the list control and the normalizer share. */
export function isNativeChatShellEnvironmentName(value: string): boolean {
  return ENV_NAME.test(value)
}

/** The persisted list as a valid, deduplicated name list; anything malformed (hand-edited file) is empty. */
export function normalizeNativeChatShellEnvironmentVariables(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return []
  }
  const names: string[] = []
  for (const entry of value) {
    // Validate each saved entry whole; re-splitting would turn "not valid" into two names.
    if (
      typeof entry === 'string' &&
      isNativeChatShellEnvironmentName(entry) &&
      !names.includes(entry)
    ) {
      names.push(entry)
    }
  }
  return names
}

export function nativeChatShellEnvironmentPolicy(
  settings: Pick<
    GlobalSettings,
    'nativeChatInheritShellEnvironment' | 'nativeChatShellEnvironmentVariables'
  > | null
): NativeChatShellEnvironmentPolicy {
  return {
    // Safe allowlist by default; full login-shell inheritance requires explicit opt-in.
    inheritAll: settings?.nativeChatInheritShellEnvironment === true,
    names: normalizeNativeChatShellEnvironmentVariables(
      settings?.nativeChatShellEnvironmentVariables
    )
  }
}
