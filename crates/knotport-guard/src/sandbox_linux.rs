use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

use super::{path_to_clean_str, real_bot_directory, SandboxConfig, SandboxError, SandboxProfile};

const SYSTEM_ROOTS: &[&str] = &[
    "/usr",
    "/bin",
    "/sbin",
    "/lib",
    "/lib32",
    "/lib64",
    "/libx32",
    "/nix/store",
    "/run/current-system/sw",
    "/etc/alternatives",
    "/etc/ld.so.cache",
    "/etc/ld.so.conf",
    "/etc/ld.so.conf.d",
    "/etc/localtime",
    "/etc/nsswitch.conf",
    "/etc/hosts",
    "/etc/host.conf",
    "/etc/resolv.conf",
    "/etc/passwd",
    "/etc/group",
    "/etc/ssl/certs",
    "/etc/ssl/openssl.cnf",
    "/etc/pki/tls/certs",
    "/etc/pki/ca-trust",
    "/etc/ca-certificates",
    "/etc/gitconfig",
    "/etc/os-release",
    "/etc/fonts",
    "/etc/profile",
    "/etc/profile.d",
    "/etc/bash.bashrc",
    "/etc/zsh",
];

const TOOLCHAIN_ROOTS: &[&str] = &[
    ".nvm",
    ".rustup",
    ".cargo",
    ".bun",
    ".volta",
    ".fnm",
    ".local/share/fnm",
    ".local/share/mise",
    ".local/share/pnpm",
    ".pnpm-store",
    ".npm",
    ".cache/node",
    ".cache/pnpm",
    ".config/git",
    ".gitconfig",
    ".gitignore",
    ".gitignore_global",
];

const WRITABLE_CACHES: &[&str] = &[
    ".npm",
    ".pnpm-store",
    ".cargo/registry",
    ".cargo/git",
    ".local/share/pnpm/store",
    ".cache/pnpm",
    ".cache/node/corepack",
];

const ADDITIONAL_SECRETS: &[&str] = &[
    ".cargo/credentials",
    ".cargo/credentials.toml",
    ".config/git/credentials",
    ".config/npm/npmrc",
];

#[derive(Default)]
struct Grants {
    mounts: BTreeMap<PathBuf, bool>,
    aliases: BTreeSet<PathBuf>,
}

impl Grants {
    fn add(&mut self, path: &Path, writable: bool, denied: &[PathBuf]) -> Result<(), SandboxError> {
        let path = super::lexical_normalize_path(path);
        if !path.is_absolute() {
            return Ok(());
        }
        let real = match path.canonicalize() {
            Ok(real) => real,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(error.into()),
        };
        if real == Path::new("/") {
            return Err(SandboxError::LinuxRootGrant(path));
        }
        if denied
            .iter()
            .any(|deny| path.starts_with(deny) || real.starts_with(deny))
        {
            return Ok(());
        }
        let entry = self.mounts.entry(real.clone()).or_default();
        *entry |= writable;
        if path != real {
            self.aliases.insert(path);
        }
        Ok(())
    }

    fn covers(&self, path: &Path, writable: bool) -> bool {
        path.ancestors()
            .any(|p| self.mounts.get(p).is_some_and(|&rw| !writable || rw))
    }

    fn append_mounts(&self, argv: &mut Vec<String>) -> Result<(), SandboxError> {
        for (path, &writable) in &self.mounts {
            if !path
                .parent()
                .is_some_and(|parent| self.covers(parent, writable))
            {
                bind(
                    argv,
                    if writable { "--bind" } else { "--ro-bind" },
                    path,
                    path,
                )?;
            }
        }
        Ok(())
    }

    fn append_aliases(&self, argv: &mut Vec<String>) -> Result<(), SandboxError> {
        let mut created = BTreeSet::new();
        for path in &self.aliases {
            for alias in path.ancestors().collect::<Vec<_>>().into_iter().rev() {
                if !fs::symlink_metadata(alias).is_ok_and(|meta| meta.is_symlink()) {
                    continue;
                }
                if !alias
                    .parent()
                    .is_some_and(|parent| self.covers(parent, false))
                    && created.insert(alias)
                {
                    let target = alias.canonicalize()?;
                    argv.extend([
                        "--symlink".into(),
                        path_to_clean_str(&target)?,
                        path_to_clean_str(alias)?,
                    ]);
                }
                break;
            }
        }
        Ok(())
    }
}

fn bind(
    argv: &mut Vec<String>,
    option: &str,
    source: &Path,
    target: &Path,
) -> Result<(), SandboxError> {
    argv.extend([
        option.into(),
        path_to_clean_str(source)?,
        path_to_clean_str(target)?,
    ]);
    Ok(())
}

fn secret_paths(config: &SandboxConfig) -> Vec<PathBuf> {
    let paths = config
        .denied_secret_dirs()
        .into_iter()
        .chain(config.denied_secret_files())
        .chain(
            ADDITIONAL_SECRETS
                .iter()
                .map(|rel| config.home_dir.join(rel)),
        )
        .chain(config.owner_control_socket.iter().cloned());
    let mut denied = BTreeSet::new();
    for raw in paths {
        let path = super::lexical_normalize_path(&raw);
        if let Ok(real) = path.canonicalize() {
            denied.insert(real);
        }
        denied.insert(path);
    }
    denied.into_iter().collect()
}

fn mask(argv: &mut Vec<String>, path: &Path) -> Result<(), SandboxError> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_symlink() => Ok(()),
        Ok(meta) if meta.is_dir() => {
            let path = path_to_clean_str(path)?;
            argv.extend(["--perms".into(), "000".into(), "--tmpfs".into(), path]);
            Ok(())
        }
        Ok(_) => bind(argv, "--ro-bind", Path::new("/dev/null"), path),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.into()),
    }
}

fn namespace_args(config: &SandboxConfig) -> Vec<String> {
    let mut argv = ["--die-with-parent", "--new-session"]
        .map(String::from)
        .to_vec();
    if config.profile != SandboxProfile::HostAdmin {
        argv.extend(
            [
                "--unshare-user",
                "--unshare-pid",
                "--unshare-ipc",
                "--unshare-uts",
                "--disable-userns",
            ]
            .map(String::from),
        );
        if config.profile != SandboxProfile::WorkspaceYolo || config.egress_proxy_port.is_some() {
            argv.push("--unshare-net".into());
        }
    }
    argv
}

fn system_grants(denied: &[PathBuf]) -> Result<Grants, SandboxError> {
    let mut grants = Grants::default();
    for path in SYSTEM_ROOTS {
        grants.add(Path::new(path), false, denied)?;
    }
    Ok(grants)
}

/// Builds Linux Bubblewrap arguments against the execution host's filesystem.
pub fn build_bwrap_args(
    config: &SandboxConfig,
    program: &str,
    args: &[String],
) -> Result<Vec<String>, SandboxError> {
    let mut argv = bwrap_mounts(config)?;
    argv.extend(["--".into(), program.into()]);
    argv.extend_from_slice(args);
    Ok(argv)
}

fn bwrap_mounts(config: &SandboxConfig) -> Result<Vec<String>, SandboxError> {
    let mut argv = namespace_args(config);
    if config.profile == SandboxProfile::HostAdmin {
        argv.extend(["--bind", "/", "/", "--dev", "/dev", "--proc", "/proc"].map(String::from));
    } else {
        argv.extend(
            [
                "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp", "--tmpfs", "/var/tmp",
            ]
            .map(String::from),
        );
        let denied = secret_paths(config);
        let mut grants = system_grants(&denied)?;
        let confined = config.profile == SandboxProfile::ConfinedChat;
        let writable = config.profile == SandboxProfile::WorkspaceYolo;
        let bots_root = config.home_dir.join(".knotport/bots");
        let mut denied_roots = denied.clone();
        denied_roots.push(bots_root.clone());
        denied_roots.extend(bots_root.canonicalize().ok());
        for home in &config.bot_homes {
            denied_roots.push(home.clone());
            denied_roots.extend(home.canonicalize().ok());
        }
        for root in config
            .readable_roots
            .iter()
            .chain(&config.readable_launch_files)
        {
            grants.add(root, false, &denied_roots)?;
        }
        if confined {
            if let Some(dir) = &config.confined_dir {
                grants.add(dir, true, &denied_roots)?;
            }
        } else {
            for root in config
                .writable_roots
                .iter()
                .chain(config.owner_writable_roots())
            {
                grants.add(root, writable, &denied_roots)?;
            }
            for rel in TOOLCHAIN_ROOTS {
                grants.add(&config.home_dir.join(rel), false, &denied_roots)?;
            }
            if writable {
                for rel in WRITABLE_CACHES {
                    grants.add(&config.home_dir.join(rel), true, &denied_roots)?;
                }
            }
        }
        grants.append_mounts(&mut argv)?;

        for path in denied_roots.iter().skip(denied.len()) {
            if grants.covers(path, false) {
                mask(&mut argv, path)?;
            }
        }

        let mut bots = Grants::default();
        if config.read_sibling_bots && !confined {
            for home in &config.bot_homes {
                if real_bot_directory(home) {
                    bots.add(home, false, &denied)?;
                }
            }
        }
        if let Some(home) = config.bot_home_dir.as_deref() {
            bots.add(home, config.profile != SandboxProfile::ReadOnly, &denied)?;
        }
        bots.append_mounts(&mut argv)?;
        grants.mounts.extend(bots.mounts);
        grants.aliases.extend(bots.aliases);

        #[cfg(unix)]
        if !confined {
            use std::os::unix::fs::FileTypeExt;
            if let Some(socket) = config.agent_broker_socket.as_deref() {
                if fs::symlink_metadata(socket).is_ok_and(|meta| meta.file_type().is_socket()) {
                    let mut broker = Grants::default();
                    broker.add(socket, false, &denied)?;
                    broker.append_mounts(&mut argv)?;
                    grants.mounts.extend(broker.mounts);
                    grants.aliases.extend(broker.aliases);
                }
            }
        }

        for path in config
            .effective_immutable_dirs()
            .into_iter()
            .chain(config.effective_immutable_files())
        {
            if let Ok(real) = path.canonicalize() {
                if grants.covers(&real, true) {
                    bind(&mut argv, "--ro-bind", &real, &real)?;
                }
            }
        }
        for path in &denied {
            if grants.covers(path, false) {
                mask(&mut argv, path)?;
            }
        }
        grants.append_aliases(&mut argv)?;
    }
    Ok(argv)
}

#[cfg(target_os = "linux")]
pub(super) fn command(
    config: &SandboxConfig,
    program: &str,
    args: &[String],
    cwd: Option<&Path>,
    env: BTreeMap<String, String>,
) -> Result<super::SandboxCommand, SandboxError> {
    use crate::sandbox_egress::{HostRelay, GUEST_SOCKET};
    use std::process::Command;

    let bwrap = [
        "/usr/bin/bwrap",
        "/bin/bwrap",
        "/usr/local/bin/bwrap",
        "/run/current-system/sw/bin/bwrap",
    ]
    .into_iter()
    .find(|path| Path::new(path).is_file())
    .ok_or(SandboxError::BubblewrapMissing)?;
    if config.profile != SandboxProfile::HostAdmin {
        let mut probe = namespace_args(config);
        probe.extend(["--dev", "/dev", "--proc", "/proc"].map(String::from));
        let system = system_grants(&[])?;
        system.append_mounts(&mut probe)?;
        system.append_aliases(&mut probe)?;
        let program = [
            "/usr/bin/true",
            "/bin/true",
            "/run/current-system/sw/bin/true",
        ]
        .into_iter()
        .find(|path| Path::new(path).is_file())
        .unwrap_or("/bin/true");
        let output = Command::new(bwrap)
            .args(probe)
            .arg("--")
            .arg(program)
            .env_clear()
            .output()?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_owned();
            return Err(if stderr.contains("Unknown option") {
                SandboxError::BubblewrapTooOld(stderr)
            } else {
                SandboxError::LinuxNamespacesUnavailable(stderr)
            });
        }
    }
    let mut bwrap_args = bwrap_mounts(config)?;
    let egress = config.egress_proxy_port.filter(|_| {
        matches!(
            config.profile,
            SandboxProfile::WorkspaceYolo | SandboxProfile::ReadOnly
        )
    });
    let relay = egress.map(HostRelay::start).transpose()?;
    if let (Some(port), Some(relay)) = (egress, &relay) {
        let helper = "/knotport-egress-relay";
        bind(
            &mut bwrap_args,
            "--ro-bind",
            &std::env::current_exe()?,
            Path::new(helper),
        )?;
        bind(
            &mut bwrap_args,
            "--ro-bind",
            &relay.socket,
            Path::new(GUEST_SOCKET),
        )?;
        bwrap_args.extend([
            "--".into(),
            helper.into(),
            "run-sandbox-egress".into(),
            port.to_string(),
        ]);
    }
    bwrap_args.extend(["--".into(), program.into()]);
    bwrap_args.extend_from_slice(args);
    let mut command = Command::new(bwrap);
    command.args(bwrap_args).env_clear().envs(env);
    if let Some(dir) = cwd {
        command.current_dir(dir);
    }
    Ok(super::SandboxCommand {
        command,
        _egress: relay,
    })
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;

    #[test]
    #[ignore = "requires Bubblewrap with working unprivileged user namespaces"]
    fn workspace_sandbox_seals_host_reads() {
        let fixture = tempfile::tempdir().unwrap();
        let workspace = fixture.path().join("workspace");
        let home = fixture.path().join("home");
        let outside = fixture.path().join("unrelated");
        fs::create_dir(&workspace).unwrap();
        fs::create_dir_all(home.join(".ssh")).unwrap();
        fs::create_dir(&outside).unwrap();
        fs::write(workspace.join("marker"), "workspace\n").unwrap();
        fs::write(home.join(".ssh/key"), "credential\n").unwrap();
        fs::write(outside.join("marker"), "outside\n").unwrap();
        let config = serde_json::from_value(serde_json::json!({
            "profile": "workspace-yolo",
            "home_dir": home,
            "writable_roots": [workspace],
            "readable_roots": [home]
        }))
        .unwrap();
        let script = "cat marker && test ! -r \"$1/marker\" && test ! -r \"$HOME/.ssh/key\"";
        let args = [
            "-c".into(),
            script.into(),
            "sh".into(),
            outside.to_str().unwrap().into(),
        ];
        let output =
            super::super::run_sandboxed_output(&config, "/bin/sh", &args, Some(&workspace))
                .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        assert_eq!(output.stdout, b"workspace\n");
    }
}
