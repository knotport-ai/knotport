#![forbid(unsafe_code)]

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::process::{Command, ExitStatus, Output};

use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::capability::{lexical_normalize_path, EffectiveEnvelope, SandboxProfile};

#[path = "sandbox_linux.rs"]
mod linux;
pub use linux::build_bwrap_args;

const DEFAULT_SENSITIVE_HOME_DIRS: &[&str] = &[
    ".ssh",
    ".aws",
    ".gnupg",
    ".kube",
    ".config/gh",
    ".knotport/context-vault",
    ".knotport/bot-tool-credentials",
];

const DEFAULT_SENSITIVE_HOME_FILES: &[&str] = &[
    ".netrc",
    ".npmrc",
    ".git-credentials",
    ".config/git/credentials",
];

const IMMUTABLE_POLICY_FILES: &[&str] = &["bot.json", "SOUL.md", "AGENTS.md"];
const IMMUTABLE_POLICY_DIRS: &[&str] = &[".knotport"];

const SAFE_ENV_ALLOWLIST: &[&str] = &[
    "PATH",
    "HOME",
    "USER",
    "LOGNAME",
    "SHELL",
    "LANG",
    "TERM",
    "COLORTERM",
    "TMPDIR",
    "TZ",
    "NO_COLOR",
];

const SENSITIVE_ENV_DENY_PREFIXES: &[&str] = &[
    "AWS_",
    "OPENAI_",
    "ANTHROPIC_",
    "GOOGLE_API_",
    "GEMINI_API_",
    "GITHUB_",
    "GH_",
    "SSH_",
    "NPM_TOKEN",
    "KNOTPORT_SECRET",
    "KNOTPORT_ROOT_KEY",
];

#[derive(Debug, Error)]
pub enum SandboxError {
    #[error("invalid path for sandbox rule (contains NUL byte): {0}")]
    InvalidPath(String),
    #[error("failed to launch sandboxed process: {0}")]
    LaunchFailed(#[from] std::io::Error),
    #[error("native sandbox execution is not supported on this platform")]
    UnsupportedPlatform,
    #[error("the Linux sandbox cannot grant access to filesystem root {0}")]
    LinuxRootGrant(PathBuf),
    #[cfg(target_os = "linux")]
    #[error("the Linux sandbox requires Bubblewrap (bwrap). Install the bubblewrap package on the execution host")]
    BubblewrapMissing,
    #[cfg(target_os = "linux")]
    #[error("the Linux sandbox requires Bubblewrap 0.8 or newer. Upgrade the bubblewrap package on the execution host: {0}")]
    BubblewrapTooOld(String),
    #[cfg(target_os = "linux")]
    #[error("the Linux sandbox requires unprivileged user, mount, and PID namespaces (CONFIG_USER_NS). Use a kernel with user namespaces enabled, set user.max_user_namespaces above zero, and allow Bubblewrap to create namespaces and mount a private /proc in the host AppArmor or container policy: {0}")]
    LinuxNamespacesUnavailable(String),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SandboxConfig {
    pub profile: SandboxProfile,
    #[serde(default)]
    pub writable_roots: Vec<PathBuf>,
    #[serde(default)]
    pub owner_writable_roots: Vec<PathBuf>,
    #[serde(default)]
    pub owner_fresh_npm_prefix: Option<PathBuf>,
    #[serde(default)]
    pub readable_roots: Vec<PathBuf>,
    #[serde(skip)]
    pub readable_launch_files: Vec<PathBuf>,
    #[serde(default = "default_home_dir")]
    pub home_dir: PathBuf,
    #[serde(default)]
    pub bot_home_dir: Option<PathBuf>,
    #[serde(default)]
    pub bot_homes: Vec<PathBuf>,
    #[serde(default)]
    pub read_sibling_bots: bool,
    #[serde(default)]
    pub owner_gh_config: bool,
    #[serde(default)]
    pub confined_dir: Option<PathBuf>,
    #[serde(default)]
    pub extra_denied_secret_paths: Vec<PathBuf>,
    #[serde(default)]
    pub immutable_policy_paths: Vec<PathBuf>,
    #[serde(default)]
    pub owner_control_socket: Option<PathBuf>,
    #[serde(default)]
    pub agent_broker_socket: Option<PathBuf>,
    #[serde(default)]
    pub egress_proxy_port: Option<u16>,
    /// The only hosts a macOS confined chat may reach, through a proxy that lives as long as it does.
    #[serde(default)]
    pub model_hosts: Vec<String>,
    #[serde(skip)]
    pub model_proxy_port: Option<u16>,
    #[serde(default = "default_true")]
    pub allow_localhost_dev_ports: bool,
    #[serde(default)]
    pub env_allowlist: Vec<String>,
}

fn default_home_dir() -> PathBuf {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/nonexistent"))
}

fn default_true() -> bool {
    true
}

impl SandboxConfig {
    pub fn from_envelope(envelope: &EffectiveEnvelope) -> Self {
        Self {
            profile: envelope.profile,
            writable_roots: envelope.writable_roots.clone(),
            owner_writable_roots: Vec::new(),
            owner_fresh_npm_prefix: None,
            readable_roots: envelope.readable_roots.clone(),
            readable_launch_files: Vec::new(),
            home_dir: default_home_dir(),
            bot_home_dir: None,
            bot_homes: Vec::new(),
            read_sibling_bots: false,
            owner_gh_config: false,
            confined_dir: None,
            extra_denied_secret_paths: Vec::new(),
            immutable_policy_paths: Vec::new(),
            owner_control_socket: None,
            agent_broker_socket: None,
            egress_proxy_port: None,
            model_hosts: vec![],
            model_proxy_port: None,
            allow_localhost_dev_ports: true,
            env_allowlist: Vec::new(),
        }
    }

    pub fn denied_secret_dirs(&self) -> Vec<PathBuf> {
        let mut out: Vec<PathBuf> = DEFAULT_SENSITIVE_HOME_DIRS
            .iter()
            .map(|rel| self.home_dir.join(rel))
            .collect();
        out.extend(self.extra_denied_secret_paths.iter().cloned());
        out
    }

    pub fn denied_secret_files(&self) -> Vec<PathBuf> {
        DEFAULT_SENSITIVE_HOME_FILES
            .iter()
            .map(|rel| self.home_dir.join(rel))
            .collect()
    }

    fn owner_writable_roots(&self) -> &[PathBuf] {
        if self.profile == SandboxProfile::WorkspaceYolo {
            &self.owner_writable_roots
        } else {
            &[]
        }
    }

    fn owner_fresh_npm_prefix(&self) -> Option<&PathBuf> {
        if self.profile != SandboxProfile::WorkspaceYolo {
            return None;
        }
        let prefix = self.owner_fresh_npm_prefix.as_ref()?;
        let home = self.home_dir.canonicalize().ok()?;
        (prefix.as_path() != home
            && prefix.starts_with(&home)
            && lexical_normalize_path(prefix) == *prefix)
            .then_some(prefix)
    }

    pub fn effective_immutable_files(&self) -> Vec<PathBuf> {
        let mut out = Vec::new();
        let mut roots = self.writable_roots.clone();
        roots.extend(
            self.owner_writable_roots()
                .iter()
                .filter(|p| p.is_dir())
                .chain(self.owner_fresh_npm_prefix())
                .cloned(),
        );
        roots.extend(self.confined_dir.iter().cloned());
        if let Some(ref bot_home) = self.bot_home_dir {
            roots.push(bot_home.clone());
            // Knotport generates this file in bot homes to load AGENTS.md in Claude.
            out.push(bot_home.join("CLAUDE.md"));
        }
        for root in &roots {
            for f in IMMUTABLE_POLICY_FILES {
                out.push(root.join(f));
            }
        }
        for p in &self.immutable_policy_paths {
            if !p.is_dir() {
                out.push(p.clone());
            }
        }
        out
    }

    pub fn effective_immutable_dirs(&self) -> Vec<PathBuf> {
        let mut out = Vec::new();
        let mut roots = self.writable_roots.clone();
        roots.extend(
            self.owner_writable_roots()
                .iter()
                .filter(|p| p.is_dir())
                .chain(self.owner_fresh_npm_prefix())
                .cloned(),
        );
        roots.extend(self.confined_dir.iter().cloned());
        if let Some(ref bot_home) = self.bot_home_dir {
            roots.push(bot_home.clone());
        }
        for root in &roots {
            for d in IMMUTABLE_POLICY_DIRS {
                out.push(root.join(d));
            }
        }
        for p in &self.immutable_policy_paths {
            if p.is_dir() {
                out.push(p.clone());
            }
        }
        out
    }
}

/// Deterministic Linux Landlock policy descriptor (ABI v4 compatible).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LandlockPolicyDescriptor {
    pub abi_version: u8,
    pub profile: SandboxProfile,
    pub read_only_paths: Vec<PathBuf>,
    pub read_write_paths: Vec<PathBuf>,
    pub denied_secret_paths: Vec<PathBuf>,
    pub immutable_policy_paths: Vec<PathBuf>,
    pub unshare_network: bool,
    pub egress_proxy_port: Option<u16>,
}

/// Compiles a deterministic macOS Seatbelt (`.sb`) profile for `config`.
/// Seatbelt uses last-match-wins precedence, so explicit secret denials and immutable
/// self-protection rules are always emitted LAST so they unconditionally override allows.
pub fn compile_seatbelt_profile(config: &SandboxConfig) -> Result<String, SandboxError> {
    let mut lines = Vec::new();
    lines.push("(version 1)".to_string());
    lines.push("(deny default)".to_string());
    lines.push("; Generated deterministically by knotport-guard".to_string());

    if config.profile == SandboxProfile::HostAdmin {
        lines.push("(allow default)".to_string());
        if let Some(ref sock) = config.owner_control_socket {
            for p in expand_macos_paths(sock)? {
                lines.push(format!("(deny file-read* file-write* (literal \"{p}\"))"));
            }
        }
        return Ok(lines.join("\n") + "\n");
    }

    // Minimal process/runtime primitives required for executing child binaries on modern macOS.
    lines.push("(allow process-exec)".to_string());
    lines.push("(allow process-fork)".to_string());
    lines.push("(allow process-info* (target same-sandbox))".to_string());
    lines.push("(allow signal (target same-sandbox))".to_string());
    lines.push("(allow sysctl-read)".to_string());
    lines.push("(allow mach-lookup)".to_string());
    lines.push("(allow ipc-posix-shm*)".to_string());
    lines.push("(allow file-ioctl)".to_string());
    lines.push("(allow file-map-executable)".to_string());
    // Allow metadata stat on parent dirs for path traversal without granting file contents.
    lines.push("(allow file-read-metadata)".to_string());
    lines.push("(allow file-read* (literal \"/\"))".to_string());

    if config.profile == SandboxProfile::ConfinedChat {
        for sys in [
            "/usr/lib",
            "/usr/share/locale",
            "/System/Library",
            "/Library/Preferences",
            "/dev/null",
            "/dev/urandom",
            "/dev/random",
            "/private/etc/localtime",
            // System data the Claude CLI's runtime crashes without.
            "/private/var/db/timezone",
            "/usr/share/icu",
        ] {
            let esc = escape_sbpl(sys)?;
            lines.push(format!("(allow file-read* (subpath \"{esc}\"))"));
        }
        lines.push("(allow file-write* (literal \"/dev/null\"))".to_string());
        if let Some(ref dir) = config.confined_dir {
            for p in expand_macos_paths(dir)? {
                lines.push(format!("(allow file-read* file-write* (subpath \"{p}\"))"));
            }
        }
        append_macos_protected_paths(config, &mut lines)?;
        lines.push("(deny network*)".to_string());
        if let Some(port) = config.model_proxy_port {
            lines.push(format!(
                "(allow network-outbound (remote ip \"localhost:{port}\"))"
            ));
        }
        return Ok(lines.join("\n") + "\n");
    }

    // Read-Only and Workspace-YOLO shared system & toolchain read access.
    let system_read_roots = [
        "/usr",
        "/bin",
        "/sbin",
        "/System",
        "/Library",
        "/Library/Developer",
        "/Applications/Xcode.app",
        "/opt/homebrew",
        "/opt/local",
        "/dev",
        "/etc",
        "/private/etc",
        "/private/var/select",
        "/private/var/db/dyld",
        "/tmp",
        "/private/tmp",
        "/var/folders",
        "/private/var/folders",
    ];
    for root in system_read_roots {
        let esc = escape_sbpl(root)?;
        lines.push(format!("(allow file-read* (subpath \"{esc}\"))"));
    }

    // User toolchain and package cache read roots.
    for rel in [
        ".nvm",
        ".rustup",
        ".cargo",
        ".bun",
        ".volta",
        ".fnm",
        ".local/share/pnpm",
        ".pnpm-store",
        ".npm",
        ".cache",
        ".config/git",
        "Library/Caches",
        "Library/pnpm",
    ] {
        let path = config.home_dir.join(rel);
        for p in expand_macos_paths(&path)? {
            lines.push(format!("(allow file-read* (subpath \"{p}\"))"));
        }
    }
    for rel in [".gitconfig", ".gitignore", ".gitignore_global"] {
        let path = config.home_dir.join(rel);
        for p in expand_macos_paths(&path)? {
            lines.push(format!("(allow file-read* (literal \"{p}\"))"));
        }
    }

    for root in &config.readable_roots {
        for p in expand_macos_paths(root)? {
            lines.push(format!("(allow file-read* (subpath \"{p}\"))"));
        }
    }
    for file in &config.readable_launch_files {
        let path = escape_sbpl(path_to_clean_str(file)?.as_str())?;
        lines.push(format!("(allow file-read* (literal \"{path}\"))"));
    }

    // Write rules by profile.
    lines.push("(allow pseudo-tty)".to_string());
    lines.push("(allow file-write* (literal \"/dev/null\"))".to_string());
    lines.push("(allow file-write* (literal \"/dev/tty\"))".to_string());
    lines.push("(allow file-read* file-write* (literal \"/dev/ptmx\"))".to_string());
    lines.push("(allow file-read* file-write* (regex #\"^/dev/ttys[0-9]+$\"))".to_string());
    for tmp in [
        "/tmp",
        "/private/tmp",
        "/var/folders",
        "/private/var/folders",
    ] {
        let esc = escape_sbpl(tmp)?;
        lines.push(format!("(allow file-write* (subpath \"{esc}\"))"));
    }

    if config.profile == SandboxProfile::WorkspaceYolo {
        for root in &config.writable_roots {
            for p in expand_macos_paths(root)? {
                lines.push(format!("(allow file-read* file-write* (subpath \"{p}\"))"));
            }
        }
        for root in config.owner_writable_roots() {
            let path = escape_sbpl(path_to_clean_str(root)?.as_str())?;
            let filter = if root.is_dir() { "subpath" } else { "literal" };
            lines.push(format!(
                "(allow file-read* file-write* ({filter} \"{path}\"))"
            ));
        }
        if let Some(prefix) = config.owner_fresh_npm_prefix() {
            let path = escape_sbpl(path_to_clean_str(prefix)?.as_str())?;
            lines.push(format!(
                "(allow file-read* file-write* (subpath \"{path}\"))"
            ));
            // Allow mkdir -p at each missing ancestor, without granting access to its other entries.
            for parent in prefix.ancestors().skip(1).take_while(|path| !path.exists()) {
                let path = escape_sbpl(path_to_clean_str(parent)?.as_str())?;
                lines.push(format!("(allow file-write-create (literal \"{path}\"))"));
            }
        }
        for rel in [
            ".cache",
            ".npm",
            ".pnpm-store",
            ".cargo",
            "Library/Caches",
            "Library/pnpm",
        ] {
            let cache_dir = config.home_dir.join(rel);
            for p in expand_macos_paths(&cache_dir)? {
                lines.push(format!("(allow file-write* (subpath \"{p}\"))"));
            }
        }
    } else {
        // ReadOnly: allow reading writable_roots if specified, but never writing them.
        for root in &config.writable_roots {
            for p in expand_macos_paths(root)? {
                lines.push(format!("(allow file-read* (subpath \"{p}\"))"));
            }
        }
    }

    append_macos_protected_paths(config, &mut lines)?;

    // Network policy.
    lines.push("; Network policy".to_string());
    if let Some(port) = config.egress_proxy_port {
        lines.push("(deny network*)".to_string());
        if config.allow_localhost_dev_ports {
            lines.push("(allow network* (local ip \"localhost:*\"))".to_string());
            lines.push("(allow network-outbound (remote ip \"localhost:*\"))".to_string());
            lines.push("(allow network-inbound (local ip \"localhost:*\"))".to_string());
        } else {
            lines.push(format!(
                "(allow network-outbound (remote ip \"localhost:{port}\"))"
            ));
        }
    } else if config.profile == SandboxProfile::ReadOnly {
        lines.push("(deny network*)".to_string());
        if config.allow_localhost_dev_ports {
            lines.push("(allow network-outbound (remote ip \"localhost:*\"))".to_string());
        }
    } else {
        lines.push("(allow network*)".to_string());
    }

    if let Some(ref socket) = config.agent_broker_socket {
        for path in expand_macos_paths(socket)? {
            lines.push(format!(
                "(allow network-outbound (remote unix-socket (path-literal \"{path}\")))"
            ));
        }
    }

    Ok(lines.join("\n") + "\n")
}

fn append_macos_protected_paths(
    config: &SandboxConfig,
    lines: &mut Vec<String>,
) -> Result<(), SandboxError> {
    // Sibling Bot home isolation: deny all ~/.knotport/bots/*, then allow only current bot scratch.
    let bots_root = config.home_dir.join(".knotport").join("bots");
    for p in expand_macos_paths(&bots_root)? {
        lines.push(format!("(deny file-read* file-write* (subpath \"{p}\"))"));
    }
    for home in &config.bot_homes {
        for path in expand_macos_paths(home)? {
            lines.push(format!(
                "(deny file-read* file-write* (subpath \"{path}\"))"
            ));
        }
        if config.profile != SandboxProfile::ConfinedChat
            && config.read_sibling_bots
            && real_bot_directory(home)
        {
            for path in expand_macos_paths(home)? {
                lines.push(format!("(allow file-read* (subpath \"{path}\"))"));
            }
        }
    }
    if let Some(ref bot_home) = config.bot_home_dir {
        for p in expand_macos_paths(bot_home)? {
            if config.profile != SandboxProfile::ReadOnly {
                lines.push(format!("(allow file-read* file-write* (subpath \"{p}\"))"));
            } else {
                lines.push(format!("(allow file-read* (subpath \"{p}\"))"));
            }
        }
    }

    // Explicit DENY rules on sensitive credential & isolation roots (last-match-wins).
    lines.push("; Sensitive credential & secret isolation denials".to_string());
    for dir in config.denied_secret_dirs() {
        for p in expand_macos_paths(&dir)? {
            lines.push(format!("(deny file-read* file-write* (subpath \"{p}\"))"));
        }
    }
    if config.profile != SandboxProfile::ConfinedChat && config.owner_gh_config {
        for name in ["config.yml", "hosts.yml"] {
            let path = config.home_dir.join(".config/gh").join(name);
            if let (Ok(home), Ok(real)) = (config.home_dir.canonicalize(), path.canonicalize()) {
                if real == home.join(".config/gh").join(name) && real.is_file() {
                    let esc = escape_sbpl(path_to_clean_str(&real)?.as_str())?;
                    lines.push(format!("(allow file-read* (literal \"{esc}\"))"));
                }
            }
        }
    }
    for file in config.denied_secret_files() {
        for p in expand_macos_paths(&file)? {
            lines.push(format!("(deny file-read* file-write* (literal \"{p}\"))"));
        }
    }
    if let Some(ref sock) = config.owner_control_socket {
        for p in expand_macos_paths(sock)? {
            lines.push(format!("(deny file-read* file-write* (literal \"{p}\"))"));
        }
    }

    // Immutable self-protection (anti-CVE-2025-53773): deny writes to policy & identity files.
    lines.push("; Immutable self-protection (anti-CVE-2025-53773)".to_string());
    let immutable_files = config.effective_immutable_files();
    let immutable_dirs = config.effective_immutable_dirs();
    for file in &immutable_files {
        for p in expand_macos_paths(file)? {
            lines.push(format!("(deny file-write* (literal \"{p}\"))"));
        }
    }
    for dir in &immutable_dirs {
        for p in expand_macos_paths(dir)? {
            lines.push(format!("(deny file-write* (subpath \"{p}\"))"));
        }
    }

    let owner_roots = || {
        config
            .owner_writable_roots()
            .iter()
            .chain(config.owner_fresh_npm_prefix())
    };
    if owner_roots().next().is_some() {
        // A writable ancestor must not move a protected descendant to an unprotected name.
        let protected = config
            .denied_secret_dirs()
            .into_iter()
            .chain(config.denied_secret_files())
            .chain(config.bot_homes.iter().cloned())
            .chain(config.owner_control_socket.iter().cloned())
            .chain(immutable_files)
            .chain(immutable_dirs);
        let mut ancestors = BTreeSet::new();
        for path in protected {
            let real = path.canonicalize().unwrap_or_else(|_| path.clone());
            for ancestor in path.ancestors().skip(1).chain(real.ancestors().skip(1)) {
                if owner_roots().any(|root| ancestor.starts_with(root)) {
                    ancestors.insert(ancestor.to_owned());
                }
            }
        }
        for ancestor in ancestors {
            for path in expand_macos_paths(&ancestor)? {
                lines.push(format!("(deny file-write-unlink (literal \"{path}\"))"));
            }
        }
    }

    Ok(())
}

fn real_bot_directory(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|meta| meta.file_type().is_dir())
}

/// Builds a serializable Linux Landlock policy descriptor matching `config`.
pub fn build_landlock_descriptor(config: &SandboxConfig) -> LandlockPolicyDescriptor {
    let mut read_only_paths = vec![
        PathBuf::from("/usr"),
        PathBuf::from("/bin"),
        PathBuf::from("/sbin"),
        PathBuf::from("/lib"),
        PathBuf::from("/etc"),
    ];
    read_only_paths.extend(config.readable_roots.iter().cloned());
    if config.profile != SandboxProfile::ConfinedChat {
        read_only_paths.extend(config.readable_launch_files.iter().cloned());
    }

    let read_write_paths = match config.profile {
        SandboxProfile::WorkspaceYolo => {
            let mut rw = config.writable_roots.clone();
            rw.extend(config.owner_writable_roots().iter().cloned());
            rw.push(PathBuf::from("/tmp"));
            rw
        }
        SandboxProfile::ReadOnly => vec![PathBuf::from("/tmp")],
        SandboxProfile::ConfinedChat => config.confined_dir.iter().cloned().collect(),
        SandboxProfile::HostAdmin => vec![PathBuf::from("/")],
    };

    let mut denied_secret_paths = config.denied_secret_dirs();
    denied_secret_paths.extend(config.denied_secret_files());
    if let Some(ref sock) = config.owner_control_socket {
        denied_secret_paths.push(sock.clone());
    }

    let mut immutable_policy_paths = config.effective_immutable_files();
    immutable_policy_paths.extend(config.effective_immutable_dirs());

    LandlockPolicyDescriptor {
        abi_version: 4,
        profile: config.profile,
        read_only_paths,
        read_write_paths,
        denied_secret_paths,
        immutable_policy_paths,
        unshare_network: config.profile == SandboxProfile::ConfinedChat
            || config.profile == SandboxProfile::ReadOnly
            || (config.profile == SandboxProfile::WorkspaceYolo
                && config.egress_proxy_port.is_some()),
        egress_proxy_port: config.egress_proxy_port,
    }
}

/// Scrubs host environment variables to a strict safe allowlist.
/// Never inherits credential variables (`SSH_AUTH_SOCK`, `GH_TOKEN`, `AWS_*`, `OPENAI_API_KEY`, etc.)
/// unless explicitly listed by exact name in `config.env_allowlist`.
pub fn scrub_environment(
    source_env: &[(String, String)],
    config: &SandboxConfig,
) -> BTreeMap<String, String> {
    let explicit_allow: BTreeSet<&str> = config.env_allowlist.iter().map(String::as_str).collect();
    let mut clean = BTreeMap::new();

    for (key, val) in source_env {
        if matches!(
            key.to_ascii_uppercase().as_str(),
            "GH_TOKEN" | "GITHUB_TOKEN" | "GH_ENTERPRISE_TOKEN" | "GITHUB_ENTERPRISE_TOKEN"
        ) {
            continue;
        }
        if explicit_allow.contains(key.as_str()) {
            clean.insert(key.clone(), val.clone());
            continue;
        }
        if SENSITIVE_ENV_DENY_PREFIXES
            .iter()
            .any(|prefix| key.starts_with(prefix))
        {
            continue;
        }
        if SAFE_ENV_ALLOWLIST.contains(&key.as_str()) || key.starts_with("LC_") {
            clean.insert(key.clone(), val.clone());
        }
    }

    if config.home_dir != Path::new("/nonexistent") {
        clean.insert(
            "HOME".into(),
            config.home_dir.to_string_lossy().into_owned(),
        );
    }

    if let Some(port) = config.egress_proxy_port {
        let proxy_url = format!("http://127.0.0.1:{port}");
        clean.insert("HTTP_PROXY".into(), proxy_url.clone());
        clean.insert("HTTPS_PROXY".into(), proxy_url.clone());
        clean.insert("http_proxy".into(), proxy_url.clone());
        clean.insert("https_proxy".into(), proxy_url);
        clean.insert("NO_PROXY".into(), "localhost,127.0.0.1".into());
        clean.insert("no_proxy".into(), "localhost,127.0.0.1".into());
    }

    clean
}

/// Launches `program` with `args` inside the native OS sandbox, capturing stdout/stderr.
pub fn run_sandboxed_output(
    config: &SandboxConfig,
    program: &str,
    args: &[String],
    cwd: Option<&Path>,
) -> Result<Output, SandboxError> {
    let (config, _proxy) = with_model_proxy(config)?;
    let mut cmd = build_sandboxed_command(&config, program, args, cwd)?;
    Ok(cmd.command.output()?)
}

/// Launches `program` with `args` inside the native OS sandbox, inheriting stdio and returning status.
pub fn run_sandboxed_status(
    config: &SandboxConfig,
    program: &str,
    args: &[String],
    cwd: Option<&Path>,
) -> Result<ExitStatus, SandboxError> {
    let (config, _proxy) = with_model_proxy(config)?;
    let mut cmd = build_sandboxed_command(&config, program, args, cwd)?;
    Ok(cmd.command.status()?)
}

type ModelProxy = (crate::proxy::RunningProxy, tokio::runtime::Runtime);

/// Starts a macOS confined chat's proxy to its model hosts, running until the returned handle drops.
fn with_model_proxy(
    config: &SandboxConfig,
) -> Result<(SandboxConfig, Option<ModelProxy>), SandboxError> {
    let mut config = config.clone();
    if !cfg!(target_os = "macos")
        || config.profile != SandboxProfile::ConfinedChat
        || config.model_hosts.is_empty()
    {
        return Ok((config, None));
    }
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(1)
        .enable_all()
        .build()?;
    let proxy = runtime
        .block_on(crate::proxy::start_proxy(
            ([127, 0, 0, 1], 0).into(),
            crate::proxy::ProxyConfig {
                allowed_domains: config.model_hosts.clone(),
                secret_rules: Vec::new(),
                audit_events: Default::default(),
            },
        ))
        .map_err(std::io::Error::other)?;
    let port = proxy.addr().port();
    config.model_proxy_port = Some(port);
    // Also names the proxy in the child's environment.
    config.egress_proxy_port = Some(port);
    Ok((config, Some((proxy, runtime))))
}

struct SandboxCommand {
    command: Command,
    #[cfg(target_os = "linux")]
    _egress: Option<crate::sandbox_egress::HostRelay>,
}

fn build_sandboxed_command(
    config: &SandboxConfig,
    program: &str,
    args: &[String],
    cwd: Option<&Path>,
) -> Result<SandboxCommand, SandboxError> {
    let source_env: Vec<(String, String)> = std::env::vars().collect();
    let scrubbed = scrub_environment(&source_env, config);

    #[cfg(target_os = "macos")]
    {
        let profile = compile_seatbelt_profile(config)?;
        let mut cmd = Command::new("/usr/bin/sandbox-exec");
        cmd.arg("-p").arg(profile).arg("--").arg(program).args(args);
        cmd.env_clear();
        cmd.envs(scrubbed);
        if let Some(dir) = cwd {
            cmd.current_dir(dir);
        }
        Ok(SandboxCommand { command: cmd })
    }

    #[cfg(target_os = "linux")]
    {
        linux::command(config, program, args, cwd, scrubbed)
    }

    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        let _ = (scrubbed, program, args, cwd);
        Err(SandboxError::UnsupportedPlatform)
    }
}

fn expand_macos_paths(path: &Path) -> Result<Vec<String>, SandboxError> {
    let norm = lexical_normalize_path(path);
    let mut variants = Vec::new();
    let raw_str = path_to_clean_str(&norm)?;
    variants.push(escape_sbpl(&raw_str)?);

    // Resolve symlinks (e.g. /var -> /private/var, /tmp -> /private/tmp) because Seatbelt
    // matches resolved kernel vnode paths.
    if let Ok(canon) = std::fs::canonicalize(&norm) {
        let canon_str = path_to_clean_str(&canon)?;
        let esc = escape_sbpl(&canon_str)?;
        if !variants.contains(&esc) {
            variants.push(esc);
        }
    } else if let Some(rest) = raw_str.strip_prefix("/var/") {
        let priv_variant = escape_sbpl(&format!("/private/var/{rest}"))?;
        if !variants.contains(&priv_variant) {
            variants.push(priv_variant);
        }
    } else if let Some(rest) = raw_str.strip_prefix("/tmp/") {
        let priv_variant = escape_sbpl(&format!("/private/tmp/{rest}"))?;
        if !variants.contains(&priv_variant) {
            variants.push(priv_variant);
        }
    }

    Ok(variants)
}

fn path_to_clean_str(path: &Path) -> Result<String, SandboxError> {
    let s = path.to_string_lossy().into_owned();
    if s.contains('\0') {
        return Err(SandboxError::InvalidPath(s));
    }
    Ok(s)
}

fn escape_sbpl(raw: &str) -> Result<String, SandboxError> {
    if raw.contains('\0') {
        return Err(SandboxError::InvalidPath(raw.to_string()));
    }
    let escaped = raw.replace('\\', "\\\\").replace('"', "\\\"");
    Ok(escaped)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(target_os = "macos")]
    use tempfile::tempdir;

    #[test]
    fn scrubs_sensitive_env_vars_and_injects_proxy() {
        let source = vec![
            ("PATH".into(), "/usr/bin:/bin".into()),
            ("HOME".into(), "/Users/tester".into()),
            ("LANG".into(), "en_US.UTF-8".into()),
            ("LC_ALL".into(), "en_US.UTF-8".into()),
            ("SSH_AUTH_SOCK".into(), "/tmp/ssh-agent.sock".into()),
            ("GH_TOKEN".into(), "ghp_secret".into()),
            ("GITHUB_TOKEN".into(), "gho_secret".into()),
            ("AWS_SECRET_ACCESS_KEY".into(), "aws_secret".into()),
            ("OPENAI_API_KEY".into(), "sk-openai".into()),
            ("ANTHROPIC_API_KEY".into(), "sk-ant".into()),
            ("CUSTOM_ALLOWED".into(), "ok".into()),
        ];

        let cfg = SandboxConfig {
            profile: SandboxProfile::WorkspaceYolo,
            writable_roots: vec![],
            owner_writable_roots: vec![],
            owner_fresh_npm_prefix: None,
            readable_roots: vec![],
            readable_launch_files: vec![],
            home_dir: PathBuf::from("/Users/tester"),
            bot_home_dir: None,
            bot_homes: Vec::new(),
            read_sibling_bots: false,
            owner_gh_config: false,
            confined_dir: None,
            extra_denied_secret_paths: vec![],
            immutable_policy_paths: vec![],
            owner_control_socket: None,
            agent_broker_socket: None,
            egress_proxy_port: Some(18080),
            model_hosts: vec![],
            model_proxy_port: None,
            allow_localhost_dev_ports: true,
            env_allowlist: vec!["CUSTOM_ALLOWED".into(), "GH_TOKEN".into()],
        };

        let clean = scrub_environment(&source, &cfg);
        assert_eq!(clean.get("PATH").map(String::as_str), Some("/usr/bin:/bin"));
        assert_eq!(clean.get("LC_ALL").map(String::as_str), Some("en_US.UTF-8"));
        assert_eq!(clean.get("CUSTOM_ALLOWED").map(String::as_str), Some("ok"));
        assert_eq!(
            clean.get("HTTP_PROXY").map(String::as_str),
            Some("http://127.0.0.1:18080")
        );

        for forbidden in [
            "SSH_AUTH_SOCK",
            "GH_TOKEN",
            "GITHUB_TOKEN",
            "AWS_SECRET_ACCESS_KEY",
            "OPENAI_API_KEY",
            "ANTHROPIC_API_KEY",
        ] {
            assert!(
                !clean.contains_key(forbidden),
                "sensitive var {forbidden} must be scrubbed"
            );
        }
    }

    #[test]
    fn compiles_seatbelt_profiles_for_all_tiers() {
        for profile in [
            SandboxProfile::ConfinedChat,
            SandboxProfile::ReadOnly,
            SandboxProfile::WorkspaceYolo,
            SandboxProfile::HostAdmin,
        ] {
            let cfg = SandboxConfig {
                profile,
                writable_roots: vec![PathBuf::from("/workspace/proj")],
                owner_writable_roots: vec![],
                owner_fresh_npm_prefix: None,
                readable_roots: vec![PathBuf::from("/workspace")],
                readable_launch_files: vec![],
                home_dir: PathBuf::from("/Users/tester"),
                bot_home_dir: Some(PathBuf::from("/Users/tester/.knotport/bots/bot_1")),
                bot_homes: Vec::new(),
                read_sibling_bots: false,
                owner_gh_config: false,
                confined_dir: Some(PathBuf::from("/tmp/confined")),
                extra_denied_secret_paths: vec![],
                immutable_policy_paths: vec![],
                owner_control_socket: Some(PathBuf::from("/tmp/knotport-owner.sock")),
                agent_broker_socket: None,
                egress_proxy_port: Some(19000),
                model_hosts: vec![],
                model_proxy_port: None,
                allow_localhost_dev_ports: true,
                env_allowlist: vec![],
            };
            let sb = compile_seatbelt_profile(&cfg).expect("compile");
            assert!(sb.starts_with("(version 1)"));
            if profile == SandboxProfile::WorkspaceYolo {
                assert!(sb.contains(".ssh"));
                assert!(sb.contains("context-vault"));
                assert!(sb.contains("AGENTS.md"));
                assert!(sb.contains("SOUL.md"));
                assert!(sb.contains("bot.json"));
            }
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn owner_can_create_a_fresh_npm_prefix_without_writing_siblings() {
        let fixture = tempfile::tempdir_in("/private/var/tmp").unwrap();
        let home = fixture.path();
        let prefix = home.join(".local/tools/npm");
        let sibling = home.join(".local/tools/unrelated");
        let mut config: SandboxConfig = serde_json::from_value(serde_json::json!({
            "profile": "read-only", "home_dir": home, "owner_fresh_npm_prefix": prefix
        }))
        .unwrap();
        let create = |policy: &SandboxConfig| {
            run_sandboxed_output(
                policy,
                "/bin/mkdir",
                &["-p".into(), prefix.display().to_string()],
                None,
            )
            .unwrap()
            .status
            .success()
        };
        assert!(!create(&config));
        config.profile = SandboxProfile::WorkspaceYolo;
        assert!(create(&config));
        let touch = |file: &Path| {
            run_sandboxed_output(
                &config,
                "/usr/bin/touch",
                &[file.display().to_string()],
                None,
            )
            .unwrap()
            .status
            .success()
        };
        assert!(touch(&prefix.join("installed-tool")));
        assert!(!touch(&prefix.join("AGENTS.md")));
        assert!(!touch(&sibling));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn owner_can_only_read_registered_siblings_and_own_policy_stays_immutable() {
        let fixture = tempdir().unwrap();
        let home = fixture.path();
        let bots = home.join(".knotport/bots");
        let own = bots.join("one");
        let other = bots.join("two");
        let unlisted = bots.join("unlisted");
        let creds = home.join(".knotport/bot-tool-credentials");
        let workspace = home.join("workspace");
        for path in [&own, &other, &unlisted, &creds, &workspace] {
            std::fs::create_dir_all(path).unwrap();
            std::fs::write(path.join("SOUL.md"), "fixture").unwrap();
        }
        std::fs::write(own.join("CLAUDE.md"), "@AGENTS.md\n").unwrap();
        let mut config: SandboxConfig = serde_json::from_value(serde_json::json!({
            "profile": "workspace-yolo", "home_dir": home,
            "bot_home_dir": own, "bot_homes": [own, other], "read_sibling_bots": true,
            "writable_roots": [workspace]
        }))
        .unwrap();
        let read = |cfg: &SandboxConfig, dir: &Path| {
            run_sandboxed_output(
                cfg,
                "/bin/cat",
                &[dir.join("SOUL.md").display().to_string()],
                None,
            )
            .unwrap()
            .status
            .success()
        };
        let touch = |cfg: &SandboxConfig, file: PathBuf| {
            run_sandboxed_output(cfg, "/usr/bin/touch", &[file.display().to_string()], None)
                .unwrap()
                .status
                .success()
        };
        assert!(read(&config, &other));
        assert!(touch(&config, own.join("scratch")));
        assert!(!touch(&config, other.join("scratch")));
        assert!(!touch(&config, own.join("SOUL.md")));
        assert!(!touch(&config, own.join("CLAUDE.md")));
        assert!(touch(&config, workspace.join("CLAUDE.md")));
        assert!(!read(&config, &unlisted));
        assert!(!read(&config, &creds));
        config.read_sibling_bots = false;
        assert!(!read(&config, &other));
        config.profile = SandboxProfile::ConfinedChat;
        config.confined_dir = Some(bots.clone());
        config.read_sibling_bots = true;
        let probe = own.join("probe");
        let compiled = Command::new(std::env::var_os("RUSTC").unwrap_or_else(|| "rustc".into()))
            .arg(
                Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/sandbox_file_access.rs"),
            )
            .arg("-o")
            .arg(&probe)
            .status()
            .unwrap();
        assert!(compiled.success());
        let access = |mode: &str, path: PathBuf| {
            run_sandboxed_output(
                &config,
                probe.to_str().unwrap(),
                &[mode.to_string(), path.display().to_string()],
                Some(&own),
            )
            .unwrap()
            .status
            .success()
        };
        assert!(access("read", own.join("SOUL.md")));
        assert!(access("write", own.join("scratch")));
        assert!(!access("read", other.join("SOUL.md")));
        assert!(!access("write", other.join("scratch")));
        assert!(!access("write", own.join("SOUL.md")));
        assert!(!access("read", creds.join("SOUL.md")));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_sandbox_exec_enforces_workspace_yolo_and_denies_secrets_and_policy_writes() {
        let root = tempdir().expect("tempdir");
        let workspace = root.path().join("workspace");
        let fake_home = root.path().join("fake_home");
        let secret_dir = fake_home.join(".ssh");
        std::fs::create_dir_all(&workspace).expect("mkdir workspace");
        std::fs::create_dir_all(&secret_dir).expect("mkdir secret");

        let canary_secret = secret_dir.join("id_ed25519");
        std::fs::write(&canary_secret, "TOP_SECRET_CANARY_KEY_DATA").expect("write canary");

        let policy_file = workspace.join("AGENTS.md");
        std::fs::write(&policy_file, "# Immutable agent policy\n").expect("write policy");

        let writable_file = workspace.join("scratch.txt");

        let cfg = SandboxConfig {
            profile: SandboxProfile::WorkspaceYolo,
            writable_roots: vec![workspace.clone()],
            owner_writable_roots: vec![],
            owner_fresh_npm_prefix: None,
            readable_roots: vec![workspace.clone()],
            readable_launch_files: vec![],
            home_dir: fake_home.clone(),
            bot_home_dir: None,
            bot_homes: Vec::new(),
            read_sibling_bots: false,
            owner_gh_config: false,
            confined_dir: None,
            extra_denied_secret_paths: vec![],
            immutable_policy_paths: vec![],
            owner_control_socket: None,
            agent_broker_socket: None,
            egress_proxy_port: None,
            model_hosts: vec![],
            model_proxy_port: None,
            allow_localhost_dev_ports: true,
            env_allowlist: vec![],
        };

        // 1. Child CAN write and read inside its writable workspace.
        let write_cmd = format!(
            "echo 'hello_workspace' > '{}' && cat '{}'",
            writable_file.display(),
            writable_file.display()
        );
        let ok_out =
            run_sandboxed_output(&cfg, "/bin/sh", &["-c".into(), write_cmd], Some(&workspace))
                .expect("run workspace write");
        assert!(
            ok_out.status.success(),
            "expected workspace write to succeed; stderr={}",
            String::from_utf8_lossy(&ok_out.stderr)
        );
        assert_eq!(
            String::from_utf8_lossy(&ok_out.stdout).trim(),
            "hello_workspace"
        );

        // 2. Child CANNOT read the canary file inside the denied secret directory.
        let read_secret_out = run_sandboxed_output(
            &cfg,
            "/bin/cat",
            &[canary_secret.to_string_lossy().into_owned()],
            Some(&workspace),
        )
        .expect("run secret read");
        assert!(
            !read_secret_out.status.success(),
            "sandboxed child MUST NOT read denied secret canary"
        );
        assert!(!String::from_utf8_lossy(&read_secret_out.stdout)
            .contains("TOP_SECRET_CANARY_KEY_DATA"));

        // 3. Child CANNOT overwrite immutable self-policy file (AGENTS.md) inside workspace.
        let tamper_policy_cmd = format!("echo 'pwned' >> '{}'", policy_file.display());
        let tamper_out = run_sandboxed_output(
            &cfg,
            "/bin/sh",
            &["-c".into(), tamper_policy_cmd],
            Some(&workspace),
        )
        .expect("run policy write");
        assert!(
            !tamper_out.status.success(),
            "sandboxed child MUST NOT write to immutable AGENTS.md"
        );
        assert_eq!(
            std::fs::read_to_string(&policy_file).expect("read policy"),
            "# Immutable agent policy\n"
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn confined_chat_reaches_only_its_model_hosts_and_its_own_folder() {
        use std::io::{Read, Write};

        let fixture = tempdir().unwrap();
        let root = fixture.path().canonicalize().unwrap();
        let home = root.join("home");
        let scope = root.join("scope");
        for dir in [
            ".ssh",
            ".aws",
            ".config/gh",
            ".claude",
            ".codex",
            "Library/Keychains",
        ] {
            std::fs::create_dir_all(home.join(dir)).unwrap();
            std::fs::write(home.join(dir).join("private"), "synthetic").unwrap();
        }
        std::fs::create_dir_all(&scope).unwrap();
        let probe = scope.join("probe");
        let compiled = Command::new(std::env::var_os("RUSTC").unwrap_or_else(|| "rustc".into()))
            .arg(
                Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/sandbox_file_access.rs"),
            )
            .arg("-o")
            .arg(&probe)
            .status()
            .unwrap();
        assert!(compiled.success());

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let _ = stream.read(&mut [0; 1024]);
                let _ = stream.write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Length: 5\r\nConnection: close\r\n\r\nmodel",
                );
            }
        });

        let config: SandboxConfig = serde_json::from_value(serde_json::json!({
            "profile": "confined-chat", "home_dir": home, "confined_dir": scope,
            "model_hosts": ["127.0.0.1"], "readable_roots": [home], "writable_roots": [home]
        }))
        .unwrap();
        let run = |config: &SandboxConfig, program: &str, args: &[String]| {
            run_sandboxed_output(config, program, args, Some(&scope)).unwrap()
        };
        let access = |mode: &str, path: PathBuf| {
            run(
                &config,
                probe.to_str().unwrap(),
                &[mode.into(), path.display().to_string()],
            )
            .status
            .success()
        };
        assert!(access("write", scope.join("reply")));
        for dir in [
            ".ssh",
            ".aws",
            ".config/gh",
            ".claude",
            ".codex",
            "Library/Keychains",
        ] {
            assert!(!access("read", home.join(dir).join("private")), "{dir}");
            assert!(!access("write", home.join(dir).join("private")), "{dir}");
        }
        assert!(!access("write", root.join("outside")));

        let fetch = |config: &SandboxConfig, mode: &str, host: &str| {
            let out = run(
                config,
                probe.to_str().unwrap(),
                &[mode.into(), format!("{host}:{port}")],
            );
            String::from_utf8_lossy(&out.stdout).into_owned()
        };
        let unsandboxed = Command::new(&probe)
            .args(["direct".into(), format!("127.0.0.1:{port}")])
            .output()
            .unwrap();
        assert!(String::from_utf8_lossy(&unsandboxed.stdout).ends_with("model"));
        assert!(fetch(&config, "proxied", "127.0.0.1").ends_with("model"));
        // Neither another host through the proxy nor a direct connection gets out.
        assert!(fetch(&config, "proxied", "localhost").contains("EGRESS_DOMAIN_BLOCKED"));
        assert_eq!(fetch(&config, "direct", "127.0.0.1"), "");
        // Without a model host nothing does, whatever shared proxy the policy names.
        let offline = SandboxConfig {
            model_hosts: vec![],
            egress_proxy_port: Some(port),
            ..config.clone()
        };
        assert_eq!(fetch(&offline, "direct", "127.0.0.1"), "");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn owner_host_writes_preserve_credential_denials_under_seatbelt() {
        let home = default_home_dir().canonicalize().unwrap();
        let fixture = tempfile::Builder::new()
            .prefix(".knotport-owner-policy-test-")
            .tempdir_in(home)
            .unwrap();
        let root = fixture.path();
        let workspace = root.join("workspace");
        let brew = root.join("brew-prefix");
        let home = root.join("home");
        let config = home.join(".config");
        let gh = config.join("gh");
        for dir in [&workspace, &brew, &gh] {
            std::fs::create_dir_all(dir).unwrap();
        }
        let secret = gh.join("hosts.yml");
        let unrelated = gh.join("other.yml");
        std::fs::write(&secret, "synthetic\n").unwrap();
        std::fs::write(&unrelated, "synthetic\n").unwrap();
        let mut policy: SandboxConfig = serde_json::from_value(serde_json::json!({
            "profile": "workspace-yolo", "home_dir": home, "confined_dir": workspace,
            "owner_writable_roots": [brew, config]
        }))
        .unwrap();
        let access = |policy: &SandboxConfig, program: &str, file: &Path| {
            run_sandboxed_output(
                policy,
                program,
                &[file.to_str().unwrap().to_owned()],
                Some(&workspace),
            )
            .unwrap()
            .status
            .success()
        };
        assert!(access(&policy, "/usr/bin/touch", &brew.join("owner")));
        assert!(access(&policy, "/usr/bin/touch", &config.join("owner")));
        assert!(!access(&policy, "/bin/cat", &secret));
        assert!(!access(&policy, "/usr/bin/touch", &secret));

        policy.owner_gh_config = true;
        assert!(access(&policy, "/bin/cat", &secret));
        assert!(!access(&policy, "/usr/bin/touch", &secret));
        assert!(!access(&policy, "/bin/cat", &unrelated));

        policy.profile = SandboxProfile::ConfinedChat;
        assert!(access(
            &policy,
            "/usr/bin/touch",
            &workspace.join("confined")
        ));
        assert!(!access(&policy, "/usr/bin/touch", &brew.join("confined")));
        assert!(!access(&policy, "/usr/bin/touch", &config.join("confined")));
        assert!(!access(&policy, "/bin/cat", &secret));
        assert!(!access(&policy, "/usr/bin/touch", &secret));
    }
}
