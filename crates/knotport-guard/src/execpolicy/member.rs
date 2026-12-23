//! Extra rules for a command run by a chat held to someone other than the owner. The owner lets a trusted
//! person's request run ordinary commands without a card, so whatever reaches the owner's credentials,
//! identity, accounts or files beyond that chat's own folder is named here and still asks.
//!
//! This reads the command and the scripts it names. It is not a sandbox: a program can hide what it does.

use std::collections::BTreeSet;
use std::path::{Component, Path, PathBuf};

use super::*;
use crate::sandbox::{
    DEFAULT_SENSITIVE_HOME_DIRS, DEFAULT_SENSITIVE_HOME_FILES, IMMUTABLE_POLICY_DIRS,
};

const MAX_SCRIPT_BYTES: u64 = 512 * 1024;

/// Credentials and Knotport's own files beyond the ones the sandbox already seals.
const MORE_PROTECTED: &[&str] = &[
    ".env",
    ".envrc",
    ".pypirc",
    ".vault-token",
    ".codex/auth.json",
    ".claude.json",
    ".claude/.credentials.json",
    ".docker/config.json",
    ".config/gcloud",
    "library/keychains",
    "id_rsa",
    "id_ed25519",
    "id_ecdsa",
    "bot.json",
    "soul.md",
    "knotport-runtime.json",
    "bot-trusted-requesters.json",
];
/// Matched as a prefix, since each build keeps its data in a folder of its own name.
const PROTECTED_PREFIXES: &[&str] = &["application support/knotport", ".config/knotport"];
const SAMPLE_ENV_SUFFIXES: &[&str] = &[".example", ".sample", ".template"];
const SECRET_VAR_ENDINGS: &[&str] = &[
    "TOKEN",
    "SECRET",
    "PASSWORD",
    "PASSWD",
    "API_KEY",
    "ACCESS_KEY",
    "PRIVATE_KEY",
    "CREDENTIALS",
];

/// They change this computer, its settings or its other programs.
const HOST_BINS: &[&str] = &[
    "at",
    "batch",
    "chsh",
    "crontab",
    "csrutil",
    "defaults",
    "diskutil",
    "docker",
    "doas",
    "dscl",
    "fdisk",
    "halt",
    "hdiutil",
    "killall",
    "launchctl",
    "networksetup",
    "open",
    "osascript",
    "passwd",
    "pbcopy",
    "pbpaste",
    "pkill",
    "pmset",
    "podman",
    "reboot",
    "screencapture",
    "scutil",
    "security",
    "service",
    "shutdown",
    "spctl",
    "su",
    "systemctl",
    "tccutil",
    "xdg-open",
];
/// They act on other computers or services, signed in as the owner.
const ACCOUNT_BINS: &[&str] = &[
    "aws",
    "az",
    "claude",
    "codex",
    "firebase",
    "flyctl",
    "ftp",
    "gcloud",
    "gemini",
    "gpg",
    "heroku",
    "hub",
    "kubectl",
    "mail",
    "nc",
    "ncat",
    "netcat",
    "netlify",
    "op",
    "pass",
    "scp",
    "sendmail",
    "sftp",
    "socat",
    "ssh",
    "ssh-add",
    "ssh-agent",
    "ssh-copy-id",
    "telnet",
    "terraform",
    "twine",
    "vercel",
    "wrangler",
];
const PACKAGE_BINS: &[&str] = &["bun", "cargo", "gem", "npm", "pnpm", "poetry", "uv", "yarn"];
const PACKAGE_ACCOUNT_VERBS: &[&str] = &[
    "access",
    "adduser",
    "deprecate",
    "dist-tag",
    "login",
    "logout",
    "owner",
    "publish",
    "push",
    "token",
    "unpublish",
    "yank",
];
const GIT_CHANGES: &[&str] = &[
    "add",
    "am",
    "apply",
    "branch",
    "checkout",
    "cherry-pick",
    "clean",
    "commit",
    "fetch",
    "gc",
    "init",
    "merge",
    "mv",
    "pull",
    "rebase",
    "reset",
    "restore",
    "revert",
    "rm",
    "stash",
    "submodule",
    "switch",
    "tag",
    "update-ref",
    "worktree",
];
const AGENT_INSTRUCTION_FILES: &[&str] = &[
    "agents.md",
    "agents.local.md",
    "agents.override.md",
    "claude.md",
    "claude.local.md",
    "gemini.md",
];

fn ask(rule: &str, reason: impl Into<String>) -> ExecDecision {
    ExecDecision::RequireOwnerApproval {
        rule: rule.into(),
        reason: reason.into(),
    }
}

pub(super) fn evaluate(source: &str, envelope: &EffectiveEnvelope, depth: usize) -> ExecDecision {
    if depth > MAX_RECURSIVE_SHELL_DEPTH {
        return ask("nested-shell-depth-exceeded", "Nested scripts are too deep");
    }
    if let Some(found) = protected_text(source, envelope) {
        return found;
    }
    let mut parser = Parser::new();
    let tree = match parser.set_language(&tree_sitter_bash::LANGUAGE.into()) {
        Ok(()) => parser.parse(source, None),
        Err(_) => None,
    };
    let Some(tree) = tree.filter(|tree| !tree.root_node().has_error()) else {
        return ask("unparseable-shell-syntax", "The command could not be read");
    };
    let mut scope = Scope {
        envelope,
        depth,
        base: envelope.writable_roots.first().cloned(),
        moved: false,
        cli_vars: BTreeSet::new(),
        local_vars: BTreeSet::new(),
        local_values_outside: false,
    };
    scope.read_names(tree.root_node(), source.as_bytes());
    scope.walk(tree.root_node(), source.as_bytes())
}

/// The owner's credentials, or this chat's identity, named anywhere in a command or a script.
fn protected_text(source: &str, envelope: &EffectiveEnvelope) -> Option<ExecDecision> {
    let plain: String = source
        .chars()
        .filter(|c| !matches!(c, '\\' | '\'' | '"'))
        .collect();
    for text in [source, plain.as_str()] {
        for (at, name) in text.match_indices("KNOTPORT_") {
            let rest = &text[at + name.len()..];
            let launcher = rest
                .strip_prefix("CLI_COMMAND")
                .is_some_and(|after| !after.starts_with('=') && !after.starts_with('_'));
            if !launcher {
                return Some(ask(
                    "member-identity-change",
                    "The command reads or changes how Knotport knows this chat",
                ));
            }
        }
        if let Some(var) = SENSITIVE_ENV_VARS.iter().find(|var| text.contains(**var)) {
            return Some(ask(
                "member-secret-variable",
                format!("The command names the credential variable {var}"),
            ));
        }
        // The disk ignores case on macOS. The chat's own folder sits inside a protected one.
        let mut lower = text.to_lowercase();
        for root in &envelope.writable_roots {
            let root = root.to_string_lossy().to_lowercase();
            if let Some(at) = root.find("/.knotport/") {
                lower = lower.replace(&root, "folder");
                for home in ["~", "$home", "${home}"] {
                    lower = lower.replace(&format!("{home}{}", &root[at..]), "folder");
                }
            }
        }
        let names = DEFAULT_SENSITIVE_HOME_DIRS
            .iter()
            .chain(DEFAULT_SENSITIVE_HOME_FILES)
            .chain(IMMUTABLE_POLICY_DIRS)
            .chain(MORE_PROTECTED);
        let named = names
            .copied()
            .find(|name| names_path(&lower, name, true))
            .or_else(|| {
                PROTECTED_PREFIXES
                    .iter()
                    .copied()
                    .find(|name| names_path(&lower, name, false))
            });
        if let Some(name) = named {
            return Some(ask(
                "member-protected-path",
                format!("The command names the protected path '{name}'"),
            ));
        }
    }
    None
}

fn names_path(text: &str, name: &str, whole: bool) -> bool {
    let word = |c: char| c.is_alphanumeric() || c == '_' || c == '-';
    text.match_indices(name).any(|(at, _)| {
        let after = &text[at + name.len()..];
        let starts = !text[..at].chars().next_back().is_some_and(word);
        let ends = !whole || !after.chars().next().is_some_and(word);
        let sample = name == ".env" && SAMPLE_ENV_SUFFIXES.iter().any(|end| after.starts_with(end));
        starts && ends && !sample
    })
}

struct Scope<'a> {
    envelope: &'a EffectiveEnvelope,
    depth: usize,
    /// Where relative paths point; `None` once the command moved somewhere this cannot tell.
    base: Option<PathBuf>,
    moved: bool,
    /// Variables that hold Knotport's CLI, and those this command sets itself.
    cli_vars: BTreeSet<String>,
    local_vars: BTreeSet<String>,
    local_values_outside: bool,
}

impl Scope<'_> {
    fn read_names(&mut self, node: Node<'_>, source: &[u8]) {
        match node.kind() {
            "variable_assignment" => {
                if let Some(name) = node.child_by_field_name("name") {
                    let name = node_text(name, source);
                    let value = node
                        .child_by_field_name("value")
                        .map(|value| extract_arg(value, source).text)
                        .unwrap_or_default();
                    if value == "${KNOTPORT_CLI_COMMAND:-knotport}"
                        || value == "${KNOTPORT_CLI_COMMAND:-knotport-dev}"
                    {
                        self.cli_vars.insert(name);
                    } else {
                        self.cli_vars.remove(&name);
                        self.local_values_outside |= self.writes_outside(&value);
                        self.local_vars.insert(name);
                    }
                }
            }
            "for_statement" => {
                if let Some(name) = node.child_by_field_name("variable") {
                    self.local_vars.insert(node_text(name, source));
                }
                let mut cursor = node.walk();
                for value in node.children_by_field_name("value", &mut cursor) {
                    let value = extract_arg(value, source).text;
                    self.local_values_outside |= self.writes_outside(&value);
                }
            }
            "command" => {
                let cmd = extract_command(node, source);
                if matches!(cmd.canonical_name.as_str(), "cd" | "pushd" | "popd") {
                    let target = cmd.args.iter().find(|arg| !arg.text.starts_with('-'));
                    self.base = match target {
                        Some(arg) if !self.moved && cmd.args.len() == 1 => self.resolve(&arg.text),
                        _ => None,
                    };
                    self.moved = true;
                }
            }
            _ => {}
        }
        let mut cursor = node.walk();
        for child in node.children(&mut cursor) {
            self.read_names(child, source);
        }
    }

    fn walk(&self, node: Node<'_>, source: &[u8]) -> ExecDecision {
        let mut decision = match node.kind() {
            "command" => self.check(&extract_command(node, source), self.depth),
            "file_redirect" => self.check_redirect(node, source),
            "simple_expansion" | "expansion" => self.check_variable(&node_text(node, source)),
            // `export -p` and the like print every variable, tokens included.
            "declaration_command" if node_text(node, source).contains("-p") => dump(),
            _ => ExecDecision::AllowSilently,
        };
        let mut cursor = node.walk();
        for child in node.children(&mut cursor) {
            decision = decision.merge(self.walk(child, source));
        }
        decision
    }

    fn check_variable(&self, text: &str) -> ExecDecision {
        let name: String = text
            .trim_start_matches(['$', '{', '!', '#'])
            .chars()
            .take_while(|c| c.is_alphanumeric() || *c == '_')
            .collect();
        let secret = SECRET_VAR_ENDINGS.iter().any(|end| name.ends_with(end));
        // `${!name}` reads a variable this cannot name.
        if text.starts_with("${!") || (secret && !self.local_vars.contains(&name)) {
            return ask(
                "member-secret-variable",
                format!("The command reads the variable '{name}', which may hold a credential"),
            );
        }
        ExecDecision::AllowSilently
    }

    fn check_redirect(&self, node: Node<'_>, source: &[u8]) -> ExecDecision {
        if !node_text(node, source).contains('>') {
            return ExecDecision::AllowSilently;
        }
        let Some(to) = node.child_by_field_name("destination") else {
            return ExecDecision::AllowSilently;
        };
        let to = extract_arg(to, source).text;
        // `2>&1` and `2>&-` name a stream, not a file.
        if to == "-" || to.chars().all(|c| c.is_ascii_digit()) {
            return ExecDecision::AllowSilently;
        }
        self.check_write(&to)
    }

    fn check_write(&self, path: &str) -> ExecDecision {
        if self.writes_outside(path) {
            return ask(
                "member-write-outside-folder",
                format!("The command changes '{path}', which is not a result file in this conversation's folder"),
            );
        }
        ExecDecision::AllowSilently
    }

    fn check_writes<'b>(&self, paths: impl Iterator<Item = &'b ExtractedArg>) -> ExecDecision {
        paths.fold(ExecDecision::AllowSilently, |all, arg| {
            all.merge(self.check_write(&arg.text))
        })
    }

    /// The absolute path `text` names, or `None` when only running it would tell.
    fn resolve(&self, text: &str) -> Option<PathBuf> {
        let home = std::env::var("HOME").unwrap_or_else(|_| "/".into());
        let text = match text.strip_prefix('~') {
            Some(rest) if rest.is_empty() || rest.starts_with('/') => format!("{home}{rest}"),
            Some(_) => return None,
            None => text.replace("${HOME}", &home).replace("$HOME", &home),
        };
        if text.contains(['$', '`']) {
            return None;
        }
        let path = Path::new(&text);
        let full = if path.is_absolute() {
            path.to_path_buf()
        } else {
            self.base.as_ref()?.join(path)
        };
        Some(lexical_normalize_path(&full))
    }

    /// True unless the path is an ordinary result file or folder in the conversation's own folder.
    fn writes_outside(&self, text: &str) -> bool {
        if matches!(
            text,
            "/dev/null" | "/dev/stdout" | "/dev/stderr" | "/dev/tty"
        ) {
            return false;
        }
        let Some(path) = self.resolve(text) else {
            return !self.uses_only_local_names(text);
        };
        let real = real_target(&path);
        !self.envelope.writable_roots.iter().any(|root| {
            let inside = |path: &Path, root: &Path| {
                path.strip_prefix(root).is_ok_and(|rest| {
                    rest.components().all(|part| match part {
                        Component::Normal(name) => {
                            let name = name.to_string_lossy().to_lowercase();
                            // Settings such as .git and .claude, and standing instructions, outlast the request.
                            !name.starts_with('.')
                                && !AGENT_INSTRUCTION_FILES.contains(&name.as_str())
                        }
                        _ => false,
                    })
                })
            };
            inside(&path, &lexical_normalize_path(root)) && inside(&real, &real_target(root))
                || inside(&path, &real_target(root)) && inside(&real, &real_target(root))
        })
    }

    /// `"$f"` in a loop over this folder's files stays in the folder.
    fn uses_only_local_names(&self, text: &str) -> bool {
        if self.local_values_outside
            || self.base.is_none()
            || self.writes_outside_base()
            || text.contains("$(")
            || text.contains(['`', '~'])
            || text.starts_with('/')
            || text.split('/').any(|part| part == "..")
        {
            return false;
        }
        text.split('$').skip(1).all(|rest| {
            let name: String = rest
                .trim_start_matches('{')
                .chars()
                .take_while(|c| c.is_alphanumeric() || *c == '_')
                .collect();
            self.local_vars.contains(&name)
        })
    }

    fn writes_outside_base(&self) -> bool {
        self.moved && self.writes_outside(".")
    }

    fn check(&self, cmd: &ExtractedCommand, depth: usize) -> ExecDecision {
        if depth > MAX_RECURSIVE_SHELL_DEPTH {
            return ask(
                "nested-shell-depth-exceeded",
                "Nested commands are too deep",
            );
        }
        let name = cmd.canonical_name.as_str();
        let operands = || cmd.args.iter().filter(|arg| !arg.text.starts_with('-'));
        let has = |flags: &[&str]| {
            cmd.args
                .iter()
                .any(|arg| flags.contains(&arg.text.as_str()))
        };
        if name.is_empty() {
            return ExecDecision::AllowSilently;
        }
        let cli_var = name
            .strip_prefix('$')
            .map(|var| var.trim_matches(['{', '}']))
            .is_some_and(|var| self.cli_vars.contains(var));
        if cli_var
            || name.starts_with("${KNOTPORT_CLI_COMMAND:-knotport")
            || matches!(name, "knotport" | "knotport-dev" | "knotport-ide")
        {
            return check_knotport(cmd);
        }
        if name.contains(['$', '`', '*', '?', '[']) {
            return ask(
                "member-unknown-program",
                format!("Only running the command shows which program '{name}' is"),
            );
        }
        if let Some(found) = self.check_reads(cmd) {
            return found;
        }

        match name {
            "env" => {
                if cmd.args.iter().any(|arg| arg.text.starts_with('-')) {
                    return ask(
                        "member-identity-change",
                        "The command runs a program without this chat's environment",
                    );
                }
                return match unwrap_wrapper_command(cmd) {
                    Some(inner) => self.check(&inner, depth + 1),
                    None => dump(),
                };
            }
            "printenv" | "set" if operands().next().is_none() && cmd.args.is_empty() => {
                return dump();
            }
            "command" | "exec" | "nohup" | "sudo" | "timeout" => {
                if let Some(inner) = unwrap_wrapper_command(cmd) {
                    return self.check(&inner, depth + 1);
                }
            }
            "nice" | "time" | "caffeinate" | "stdbuf" | "xargs" => {
                let first = cmd.args.iter().position(|arg| {
                    !arg.text.starts_with('-')
                        && arg.text.parse::<i64>().is_err()
                        && arg.text != "{}"
                });
                let Some(inner) = first.and_then(|at| build_subcommand(&cmd.args, at)) else {
                    return ExecDecision::AllowSilently;
                };
                if name == "xargs" && self.acts_on_operands(&inner) {
                    return ask(
                        "member-unknown-targets",
                        format!(
                            "Only running the command shows what '{}' acts on",
                            inner.canonical_name
                        ),
                    );
                }
                return self.check(&inner, depth + 1);
            }
            "find" => return self.check_find(cmd, depth),
            "git" => return self.check_git(cmd),
            "gh" => return check_gh(cmd),
            "curl" | "wget" => {
                if sends_data(cmd) {
                    return ask(
                        "member-external-write",
                        "The command sends data to a server",
                    );
                }
            }
            "brew" => {
                let verb = operands().next().map(|arg| arg.text.as_str());
                if !matches!(verb, Some("list" | "info" | "search" | "deps") | None) {
                    return ask(
                        "member-host-change",
                        "The command changes installed software",
                    );
                }
            }
            "rsync" if operands().any(|arg| arg.text.contains(':')) => {
                return ask(
                    "member-external-write",
                    "The command copies to or from another computer",
                );
            }
            "kill" => {
                let own_job = |arg: &ExtractedArg| {
                    arg.text.starts_with(['-', '%']) || matches!(arg.text.as_str(), "$!" | "0")
                };
                if !cmd.args.iter().all(own_job) {
                    return ask("member-host-change", "The command stops another process");
                }
            }
            "source" | "." => {
                return match cmd.args.first() {
                    Some(script) => self.check_script(&script.text, true),
                    None => ExecDecision::AllowSilently,
                };
            }
            _ => {}
        }
        if HOST_BINS.contains(&name) || name.starts_with("mkfs") {
            return ask(
                "member-host-change",
                format!("'{name}' acts on this computer, not on this conversation"),
            );
        }
        if ACCOUNT_BINS.contains(&name) {
            return ask(
                "member-external-write",
                format!("'{name}' may act with the owner's accounts"),
            );
        }
        if PACKAGE_BINS.contains(&name) {
            if operands().any(|arg| PACKAGE_ACCOUNT_VERBS.contains(&arg.text.as_str())) {
                return ask(
                    "member-external-write",
                    format!("'{name}' may act with the owner's account"),
                );
            }
            if has(&["-g", "--global", "global"]) {
                return ask(
                    "member-host-change",
                    "The command changes installed software",
                );
            }
        }
        if SHELL_BINS.contains(&name) {
            if let Some(script) = extract_shell_c_argument(&cmd.args) {
                return evaluate(&script.text, self.envelope, depth + 1);
            }
            return match operands().next() {
                Some(script) => self.check_script(&script.text, true),
                None => ask(
                    "member-unknown-program",
                    "The shell runs text this cannot read",
                ),
            };
        }
        if SCRIPT_INTERPRETER_BINS.contains(&name)
            && !has(&["-c", "-e", "--eval", "-p", "--print", "-m"])
        {
            if let Some(script) = operands().next() {
                return self
                    .check_script(&script.text, false)
                    .merge(self.check_files(cmd));
            }
        }
        self.check_program(cmd).merge(self.check_files(cmd))
    }

    /// A program named by its path: read it, unless it belongs to the system.
    fn check_program(&self, cmd: &ExtractedCommand) -> ExecDecision {
        let typed = cmd.raw_text.split_whitespace().next().unwrap_or_default();
        let typed = typed.trim_matches(['"', '\'']);
        let system = ["/bin/", "/sbin/", "/usr/", "/opt/"];
        if !typed.contains('/')
            || typed.contains('=')
            || system.iter().any(|dir| typed.starts_with(dir))
        {
            return ExecDecision::AllowSilently;
        }
        self.check_script(typed, false)
    }

    /// What a script says is held to the same rules. One the command creates is in the command's own text.
    fn check_script(&self, script: &str, shell: bool) -> ExecDecision {
        let unreadable = || {
            ask(
                "member-unknown-program",
                format!("The script '{script}' could not be read"),
            )
        };
        let Some(path) = self.resolve(script) else {
            return unreadable();
        };
        let Ok(found) = std::fs::metadata(&path) else {
            return ExecDecision::AllowSilently;
        };
        if !found.is_file() || found.len() > MAX_SCRIPT_BYTES {
            return unreadable();
        }
        let Ok(text) = std::fs::read_to_string(&path) else {
            return unreadable();
        };
        let runs_shell = text.lines().next().is_some_and(|line| {
            line.starts_with("#!") && SHELL_BINS.iter().any(|bin| line.trim_end().ends_with(bin))
        });
        if shell || runs_shell || path.extension().is_some_and(|end| end == "sh") {
            return evaluate(&text, self.envelope, self.depth + 1);
        }
        protected_text(&text, self.envelope).unwrap_or(ExecDecision::AllowSilently)
    }

    /// Hidden names behind a wildcard, and whole-home reads, reach credentials without naming them.
    fn check_reads(&self, cmd: &ExtractedCommand) -> Option<ExecDecision> {
        let home = std::env::var("HOME").unwrap_or_else(|_| "/".into());
        let only_lists = matches!(
            cmd.canonical_name.as_str(),
            "ls" | "cd"
                | "pushd"
                | "echo"
                | "printf"
                | "stat"
                | "du"
                | "df"
                | "find"
                | "test"
                | "["
        );
        for arg in &cmd.args {
            let hidden_glob = arg.raw == arg.text
                && arg.text.split('/').any(|part| {
                    part.starts_with(['.', '*', '?', '['])
                        && part.contains(['*', '?', '[', '{'])
                        && (part.starts_with('.') || arg.text.starts_with(['~', '$', '/']))
                        && !only_lists
                });
            let whole_home = !only_lists
                && arg.text.starts_with(['/', '~', '$', '.'])
                && self
                    .resolve(&arg.text)
                    .is_some_and(|path| Path::new(&home).starts_with(&path));
            if hidden_glob || whole_home {
                return Some(ask(
                    "member-wide-read",
                    format!("'{}' may take in the owner's private files", arg.text),
                ));
            }
        }
        None
    }

    fn acts_on_operands(&self, cmd: &ExtractedCommand) -> bool {
        is_mutating_command(cmd)
            || SCRIPT_INTERPRETER_BINS.contains(&cmd.canonical_name.as_str())
            || matches!(
                cmd.canonical_name.as_str(),
                "git" | "gh" | "sed" | "perl" | "unlink" | "shred" | "xargs" | "curl"
            )
    }

    fn check_find(&self, cmd: &ExtractedCommand, depth: usize) -> ExecDecision {
        let starts = cmd
            .args
            .iter()
            .take_while(|arg| !arg.text.starts_with(['-', '(', '!']));
        let runs = cmd
            .args
            .iter()
            .position(|arg| matches!(arg.text.as_str(), "-exec" | "-execdir" | "-ok" | "-okdir"));
        let deletes = cmd
            .args
            .iter()
            .any(|arg| arg.text == "-delete" || arg.text.starts_with("-fprint"));
        let mut decision = ExecDecision::AllowSilently;
        if let Some(inner) = runs.and_then(|at| build_subcommand(&cmd.args, at + 1)) {
            decision = decision.merge(self.check(&inner, depth + 1));
            // `find ~ -exec cat {} +` reads every file it meets.
            if starts.clone().any(|arg| self.writes_outside(&arg.text)) {
                decision = decision.merge(ask(
                    "member-wide-read",
                    "The command runs a program on files outside this conversation's folder",
                ));
            }
        }
        if deletes {
            decision = decision.merge(self.check_writes(starts));
        }
        decision
    }

    fn check_git(&self, cmd: &ExtractedCommand) -> ExecDecision {
        let mut elsewhere = self.moved && self.writes_outside(".");
        let mut at = 0;
        while let Some(arg) = cmd.args.get(at) {
            let value = cmd
                .args
                .get(at + 1)
                .map(|arg| arg.text.as_str())
                .unwrap_or_default();
            match arg.text.as_str() {
                "-C" | "--git-dir" | "--work-tree" => {
                    elsewhere |= self.writes_outside(value);
                    at += 2;
                }
                "-c" => {
                    if !["user.", "color.", "init.", "core.quotepath"]
                        .iter()
                        .any(|safe| value.starts_with(safe))
                    {
                        return ask(
                            "member-unknown-program",
                            "A git setting can run another program",
                        );
                    }
                    at += 2;
                }
                flag if flag.starts_with("--git-dir=") || flag.starts_with("--work-tree=") => {
                    elsewhere = true;
                    at += 1;
                }
                flag if flag.starts_with('-') => at += 1,
                _ => break,
            }
        }
        let Some(verb) = cmd.args.get(at).map(|arg| arg.text.as_str()) else {
            return ExecDecision::AllowSilently;
        };
        let rest = &cmd.args[at + 1..];
        match verb {
            "push" | "send-email" | "credential" | "request-pull" => ask(
                "member-external-write",
                format!("'git {verb}' acts with the owner's account"),
            ),
            "config"
                if rest
                    .iter()
                    .any(|arg| matches!(arg.text.as_str(), "--global" | "--system")) =>
            {
                ask(
                    "member-host-change",
                    "The command concerns the owner's own git settings",
                )
            }
            "clone" => {
                self.check_writes(rest.iter().filter(|arg| !arg.text.starts_with('-')).skip(1))
            }
            _ if elsewhere && (GIT_CHANGES.contains(&verb) || verb == "config") => ask(
                "member-write-outside-folder",
                format!("'git {verb}' may change a repository outside this conversation's folder"),
            ),
            _ => ExecDecision::AllowSilently,
        }
    }

    fn check_files(&self, cmd: &ExtractedCommand) -> ExecDecision {
        let operands = || cmd.args.iter().filter(|arg| !arg.text.starts_with('-'));
        let after = |flags: &[&str]| {
            cmd.args
                .iter()
                .zip(cmd.args.iter().skip(1))
                .filter(|(flag, _)| flags.contains(&flag.text.as_str()))
                .map(|(_, value)| value)
                .collect::<Vec<_>>()
        };
        let mut decision = self.check_writes(
            after(&[
                "-o",
                "-O",
                "--output",
                "--out",
                "--outfile",
                "--output-dir",
                "--target-directory",
            ])
            .into_iter(),
        );
        for arg in &cmd.args {
            if let Some((flag, path)) = arg.text.split_once('=') {
                if matches!(
                    flag,
                    "--output" | "--out" | "--outfile" | "--output-dir" | "of"
                ) {
                    decision = decision.merge(self.check_write(path));
                }
            }
        }
        let named = match cmd.canonical_name.as_str() {
            "rm" | "rmdir" | "mv" | "mkdir" | "touch" | "tee" | "truncate" | "chmod" | "chown"
            | "ln" | "unlink" | "shred" | "gzip" | "gunzip" | "bzip2" | "xz" => {
                self.check_writes(operands())
            }
            "cp" | "install" | "ditto" | "rsync" => {
                let into = after(&["-t"]);
                self.check_writes(into.into_iter().chain(operands().next_back()))
            }
            "sed" | "perl"
                if cmd
                    .args
                    .iter()
                    .any(|arg| arg.text.starts_with("-i") || arg.text == "--in-place") =>
            {
                self.check_writes(operands().next_back().into_iter())
            }
            "unzip" => self.check_writes(after(&["-d"]).into_iter()),
            "zip" => self.check_writes(operands().take(1)),
            "tar" => {
                let creates = cmd.args.first().is_some_and(|arg| {
                    arg.text.trim_start_matches('-').contains('c') && !arg.text.starts_with("--")
                });
                if creates {
                    self.check_writes(
                        operands()
                            .filter(|arg| arg.text != cmd.args[0].text)
                            .take(1),
                    )
                } else {
                    self.check_writes(after(&["-C", "--directory"]).into_iter())
                }
            }
            _ => ExecDecision::AllowSilently,
        };
        decision.merge(named)
    }
}

fn dump() -> ExecDecision {
    ask(
        "member-secret-variable",
        "The command prints every variable, credentials included",
    )
}

/// Follows links as far as the path exists, so a link inside the folder does not hide where it leads.
fn real_target(path: &Path) -> PathBuf {
    let mut missing = Vec::new();
    let mut at = path;
    loop {
        if let Ok(real) = at.canonicalize() {
            return missing
                .iter()
                .rev()
                .fold(real, |full, part| full.join(part));
        }
        match (at.parent(), at.file_name()) {
            (Some(parent), Some(name)) => {
                missing.push(name.to_os_string());
                at = parent;
            }
            _ => return path.to_path_buf(),
        }
    }
}

/// Knotport's own help, and what a chat may ask of other people's bots. The host holds each call to this
/// chat; every other command can reach the owner's tools, workers or accounts.
fn check_knotport(cmd: &ExtractedCommand) -> ExecDecision {
    let args: Vec<&str> = cmd.args.iter().map(|arg| arg.text.as_str()).collect();
    let elsewhere = args.iter().any(|arg| {
        [
            "--environment",
            "--host",
            "--pairing",
            "--remote",
            "--from-bot",
        ]
        .iter()
        .any(|flag| arg.starts_with(flag))
    });
    let allowed = matches!(
        args.as_slice(),
        ["help", ..]
            | ["--help" | "--version"]
            | ["skills", "get" | "list", ..]
            | ["bot", "delegate" | "delegations" | "discuss", ..]
    );
    if allowed && !elsewhere {
        return ExecDecision::AllowSilently;
    }
    ask(
        "member-knotport-command",
        "This Knotport command may act for the owner",
    )
}

fn check_gh(cmd: &ExtractedCommand) -> ExecDecision {
    let words: Vec<&str> = cmd
        .args
        .iter()
        .map(|arg| arg.text.as_str())
        .filter(|arg| !arg.starts_with('-'))
        .collect();
    let writes = cmd.args.iter().any(|arg| {
        [
            "-X",
            "-f",
            "-F",
            "--method",
            "--field",
            "--raw-field",
            "--input",
        ]
        .iter()
        .any(|flag| arg.text.starts_with(flag))
    });
    let reads = matches!(
        words.as_slice(),
        ["search", ..]
            | [
                "pr" | "issue" | "repo" | "release" | "run" | "workflow",
                "view" | "list" | "status" | "diff" | "checks",
                ..
            ]
    ) || (matches!(words.as_slice(), ["api", ..]) && !writes);
    if reads {
        return ExecDecision::AllowSilently;
    }
    ask(
        "member-external-write",
        "The command acts with the owner's GitHub account",
    )
}

fn sends_data(cmd: &ExtractedCommand) -> bool {
    let next = |at: usize| {
        cmd.args
            .get(at + 1)
            .map(|arg| arg.text.as_str())
            .unwrap_or_default()
    };
    let reads = |method: &str| matches!(method.to_ascii_uppercase().as_str(), "GET" | "HEAD");
    cmd.args.iter().enumerate().any(|(at, arg)| {
        let text = arg.text.as_str();
        if let Some(long) = text.strip_prefix("--") {
            let (flag, value) = long.split_once('=').unwrap_or((long, next(at)));
            return match flag {
                "request" | "method" => !reads(value),
                "json" | "form" | "form-string" | "upload-file" | "config" | "url-query" => true,
                _ => ["data", "post-", "body-"]
                    .iter()
                    .any(|start| flag.starts_with(start)),
            };
        }
        if cmd.canonical_name != "curl" || !text.starts_with('-') {
            return false;
        }
        for (index, flag) in text.char_indices().skip(1) {
            let joined = &text[index + flag.len_utf8()..];
            match flag {
                'd' | 'F' | 'T' | 'K' | 'Q' => return true,
                'X' => return !reads(if joined.is_empty() { next(at) } else { joined }),
                // These take the rest of the word as their value.
                'A' | 'b' | 'c' | 'C' | 'D' | 'e' | 'E' | 'H' | 'm' | 'o' | 'r' | 'u' | 'w'
                | 'x' => return false,
                _ => {}
            }
        }
        false
    })
}

#[cfg(test)]
#[path = "member_tests.rs"]
mod tests;
