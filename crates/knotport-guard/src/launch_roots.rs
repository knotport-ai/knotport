use knotport_guard::sandbox::SandboxConfig;
use serde::Deserialize;
use std::collections::BTreeSet;
use std::ffi::OsStr;
use std::fs::{self, File};
use std::io::{ErrorKind, Read};
use std::path::{Path, PathBuf};

#[derive(Default, Deserialize)]
pub struct LaunchPrograms {
    #[serde(default)]
    commands: Vec<PathBuf>,
    #[serde(default)]
    bundle_commands: Vec<PathBuf>,
    #[serde(default)]
    search_path: Vec<PathBuf>,
    node_script: Option<PathBuf>,
}

fn package(file: &Path) -> Option<&Path> {
    file.ancestors().skip(1).find(|dir| {
        let Some(parent) = dir.parent() else {
            return false;
        };
        let is_scope = |path: &Path| {
            path.file_name()
                .and_then(OsStr::to_str)
                .is_some_and(|name| name.starts_with('@'))
        };
        let modules = Some(OsStr::new("node_modules"));
        (!is_scope(dir) && parent.file_name() == modules)
            || (is_scope(parent) && parent.parent().and_then(Path::file_name) == modules)
    })
}

fn has_node_shebang(file: &Path) -> bool {
    let mut header = Vec::new();
    if File::open(file)
        .and_then(|file| file.take(256).read_to_end(&mut header))
        .is_err()
    {
        return false;
    }
    let Some(line) = header.strip_prefix(b"#!") else {
        return false;
    };
    let line = line.split(|&byte| byte == b'\n').next().unwrap_or_default();
    let Ok(line) = str::from_utf8(line) else {
        return false;
    };
    line.split_ascii_whitespace().eq(["/usr/bin/env", "node"])
}

fn nearest_node_manifest(script: &Path) -> Option<PathBuf> {
    for dir in script.ancestors().skip(1) {
        if dir.parent().is_none() || dir.file_name() == Some(OsStr::new("node_modules")) {
            break;
        }
        let manifest = dir.join("package.json");
        match fs::symlink_metadata(&manifest) {
            Ok(meta) if meta.is_dir() => continue,
            Ok(meta) if meta.is_file() => return Some(manifest),
            Err(err) if err.kind() == ErrorKind::NotFound => continue,
            // A manifest link must not confer access to an arbitrary file.
            _ => break,
        }
    }
    None
}

fn bundle(file: &Path) -> Option<&Path> {
    file.ancestors().find(|dir| {
        if dir.extension() != Some(OsStr::new("app")) {
            return false;
        }
        let relative = file.strip_prefix(dir).expect("ancestor");
        relative == Path::new("Contents/Resources/bin/knotport")
            || relative.parent() == Some(Path::new("Contents/MacOS"))
    })
}

impl LaunchPrograms {
    fn locate(&self, command: &Path) -> Option<PathBuf> {
        if command.is_absolute() {
            return Some(command.to_owned());
        }
        if command.components().count() != 1 || command.file_name() != Some(command.as_os_str()) {
            return None;
        }
        self.search_path
            .iter()
            .filter(|dir| dir.is_absolute())
            .map(|dir| dir.join(command))
            .find(|file| {
                file.metadata().is_ok_and(|meta| {
                    #[cfg(unix)]
                    {
                        use std::os::unix::fs::PermissionsExt;
                        meta.is_file() && meta.permissions().mode() & 0o111 != 0
                    }
                    #[cfg(not(unix))]
                    {
                        meta.is_file()
                    }
                })
            })
    }

    pub fn apply(self, config: &mut SandboxConfig) {
        let mut roots = BTreeSet::new();
        let mut manifests = BTreeSet::new();
        let denied = config.denied_secret_dirs();
        let mut add = |path: &Path, with_bundle: bool| {
            let Ok(real) = path.canonicalize() else {
                return;
            };
            if !real.is_file() || denied.iter().any(|dir| real.starts_with(dir)) {
                return;
            }
            roots.insert(path.to_owned());
            if let Some(dir) = package(&real) {
                roots.insert(dir.to_owned());
            } else if real.extension().is_none() && has_node_shebang(&real) {
                // Node infers the entrypoint format from the manifest above the real script.
                if let Some(manifest) = nearest_node_manifest(&real)
                    .filter(|file| !denied.iter().any(|dir| file.starts_with(dir)))
                {
                    manifests.insert(manifest);
                }
            }
            if with_bundle {
                if let Some(dir) = bundle(&real) {
                    roots.insert(dir.to_owned());
                }
            }
            roots.insert(real);
        };
        for command in self.commands.iter().chain(&self.bundle_commands) {
            if let Some(path) = self.locate(command) {
                add(&path, self.bundle_commands.contains(command));
            }
        }
        if let Some(script) = self.node_script.as_ref().filter(|p| p.is_absolute()) {
            add(script, false);
        }
        for root in roots {
            if !config.readable_roots.contains(&root) {
                config.readable_roots.push(root);
            }
        }
        config.readable_launch_files.extend(manifests);
    }
}

#[derive(Deserialize)]
pub struct LaunchSandbox {
    #[serde(flatten)]
    pub config: SandboxConfig,
    #[serde(default)]
    pub launch_programs: LaunchPrograms,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundle_roots_match_only_known_launcher_layouts() {
        let app = Path::new("/Applications/Example.app");
        assert_eq!(
            bundle(&app.join("Contents/Resources/bin/knotport")),
            Some(app)
        );
        assert_eq!(bundle(&app.join("Contents/MacOS/Example")), Some(app));
        assert_eq!(bundle(&app.join("Contents/Resources/image.png")), None);
    }

    #[cfg(unix)]
    #[test]
    fn a_late_bound_link_grants_its_target_and_package_only() {
        use std::fs;
        use std::os::unix::fs::{symlink, PermissionsExt};
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path().canonicalize().unwrap();
        let pkg = root.join("node_modules/@scope/tool");
        let target = pkg.join("bin/cli");
        let bin = root.join("bin");
        fs::create_dir_all(target.parent().unwrap()).unwrap();
        fs::create_dir(&bin).unwrap();
        fs::write(&target, "").unwrap();
        fs::set_permissions(&target, fs::Permissions::from_mode(0o755)).unwrap();
        symlink(&target, bin.join("agent")).unwrap();
        let mut launch: LaunchSandbox = serde_json::from_value(serde_json::json!({
            "profile":"workspace-yolo", "home_dir":root,
            "launch_programs":{"commands":["agent"],"search_path":[bin]}
        }))
        .unwrap();
        launch.launch_programs.apply(&mut launch.config);
        assert!(launch.config.readable_roots.contains(&target));
        assert!(launch.config.readable_roots.contains(&pkg));
        assert!(!launch.config.readable_roots.contains(&root));
        assert!(!launch
            .config
            .readable_roots
            .contains(&root.join("node_modules")));
    }

    #[cfg(unix)]
    #[test]
    fn a_registered_node_script_grants_only_the_nearest_real_manifest() {
        use knotport_guard::sandbox::compile_seatbelt_profile;
        use std::os::unix::fs::symlink;

        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path().canonicalize().unwrap();
        let entry = root.join("tools/bin/server");
        let manifest = root.join("tools/package.json");
        let alias = root.join("server");
        fs::create_dir_all(entry.parent().unwrap()).unwrap();
        fs::write(&entry, "#!/usr/bin/env node\n").unwrap();
        fs::write(&manifest, r#"{"type":"module"}"#).unwrap();
        fs::write(root.join("package.json"), r#"{"type":"commonjs"}"#).unwrap();
        symlink(&entry, &alias).unwrap();

        let launch = || {
            let mut launch: LaunchSandbox = serde_json::from_value(serde_json::json!({
                "profile":"workspace-yolo", "home_dir":root,
                "launch_programs":{"commands":[alias]}
            }))
            .unwrap();
            launch.launch_programs.apply(&mut launch.config);
            launch.config
        };
        let config = launch();
        assert_eq!(config.readable_roots, [alias.clone(), entry]);
        assert_eq!(
            config.readable_launch_files,
            std::slice::from_ref(&manifest)
        );
        let seatbelt = compile_seatbelt_profile(&config).unwrap();
        assert!(seatbelt.contains(&format!(
            "(allow file-read* (literal \"{}\"))",
            manifest.display()
        )));

        fs::remove_file(&manifest).unwrap();
        symlink(root.join("package.json"), &manifest).unwrap();
        assert!(launch().readable_launch_files.is_empty());
    }
}
