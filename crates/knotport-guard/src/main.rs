#![forbid(unsafe_code)]

#[cfg(unix)]
mod github_cli_args;
#[cfg(unix)]
mod github_cli_client;
mod launch_roots;

use std::collections::{BTreeMap, BTreeSet};
use std::io::{self, Read};
use std::path::PathBuf;
use std::process::ExitCode;
use std::time::{SystemTime, UNIX_EPOCH};

use clap::{Parser, Subcommand, ValueEnum};
use serde_json::json;

use knotport_guard::audit::verify_chain;
use knotport_guard::capability::{
    parse_verifying_key_hex, ActsFor, AttenuationBlock, AuthorityBlock, CapabilityToken,
    EffectiveEnvelope, PrincipalKind, RootKeyPair, SandboxProfile,
};
use knotport_guard::device_sig::{
    verify_remote_command, NonceCache, SignedRemoteCommand, DEFAULT_REPLAY_WINDOW_SECS,
};
use knotport_guard::execpolicy::{evaluate_command, ExecDecision};
use knotport_guard::mcp_pin::{
    compute_manifest_hash, verify_pin, McpServerManifest, PinVerificationResult,
};
use knotport_guard::proxy::run_proxy_daemon;
use knotport_guard::sandbox::{
    build_bwrap_args, build_landlock_descriptor, compile_seatbelt_profile, run_sandboxed_status,
    SandboxConfig,
};

#[derive(Parser)]
#[command(
    name = "knotport-guard",
    version,
    about = "Knotport Rust Security Kernel (Trusted Computing Base)"
)]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Clone, Copy, ValueEnum)]
enum SandboxPlatform {
    Macos,
    Linux,
}

#[derive(Subcommand)]
enum Commands {
    #[cfg(unix)]
    #[command(hide = true)]
    GithubCli {
        #[arg(last = true, required = true)]
        args: Vec<String>,
    },
    /// Issue a root-signed Ed25519 capability token from an AuthorityBlock JSON.
    IssueToken {
        /// AuthorityBlock JSON (reads stdin if omitted).
        #[arg(long)]
        authority_json: Option<String>,
        /// 32-byte hex Ed25519 root private key. Generates a fresh keypair if omitted.
        #[arg(long)]
        root_key_hex: Option<String>,
        /// Seal the issued token immediately so it cannot be attenuated further.
        #[arg(long, default_value_t = false)]
        seal: bool,
    },
    /// Monotonically attenuate an existing capability token offline.
    AttenuateToken {
        /// Encoded capability token (`kpg1....`).
        #[arg(long)]
        token: String,
        /// AttenuationBlock JSON (reads stdin if omitted).
        #[arg(long)]
        attenuation_json: Option<String>,
        /// Seal the resulting token so no further attenuations can be appended.
        #[arg(long, default_value_t = false)]
        seal: bool,
    },
    /// Verify a capability token offline and print its computed EffectiveEnvelope JSON.
    VerifyToken {
        /// Encoded capability token (`kpg1....`).
        #[arg(long)]
        token: String,
        /// 32-byte hex Ed25519 root public key.
        #[arg(long)]
        root_public_key_hex: String,
        /// Unix timestamp override for verification (defaults to current wall clock).
        #[arg(long)]
        now: Option<i64>,
        /// Repeatable revoked token IDs.
        #[arg(long = "revoked-id")]
        revoked_ids: Vec<String>,
    },
    /// Evaluate a shell command using the tree-sitter-bash AST policy engine.
    CheckExec {
        /// Shell command string to evaluate.
        #[arg(long)]
        command: String,
        /// EffectiveEnvelope JSON policy (defaults to WorkspaceYolo rooted at CWD).
        #[arg(long)]
        policy_json: Option<String>,
    },
    /// Compile and print a native OS sandbox profile (Seatbelt .sb or Linux bwrap+Landlock JSON).
    PrintSandboxProfile {
        /// SandboxConfig or EffectiveEnvelope JSON (reads stdin if omitted).
        #[arg(long)]
        policy_json: Option<String>,
        /// Target OS sandbox format (defaults to current platform).
        #[arg(long, value_enum)]
        platform: Option<SandboxPlatform>,
    },
    /// Execute a command inside the native OS sandbox with scrubbed environment.
    Exec {
        /// SandboxConfig or EffectiveEnvelope JSON.
        #[arg(long)]
        policy_json: String,
        /// Optional working directory for the sandboxed child.
        #[arg(long)]
        cwd: Option<PathBuf>,
        /// Evaluate command through Bash AST execpolicy before launching (denies/blocks non-allow).
        #[arg(long, default_value_t = false)]
        check_ast: bool,
        /// Command and arguments to execute after `--`.
        #[arg(last = true, required = true)]
        cmd: Vec<String>,
    },
    #[cfg(target_os = "linux")]
    #[command(hide = true)]
    RunSandboxEgress {
        port: u16,
        #[arg(last = true, required = true)]
        cmd: Vec<String>,
    },
    /// Compute or verify a canonical SHA-256 MCP server tool manifest pin.
    VerifyMcpPin {
        /// Expected SHA-256 hex digest. If omitted, outputs the computed canonical hash.
        #[arg(long)]
        expected_hash: Option<String>,
        /// Observed McpServerManifest JSON (reads stdin if omitted).
        #[arg(long)]
        manifest_json: Option<String>,
        /// Optional baseline McpServerManifest JSON for per-tool drift diffing.
        #[arg(long)]
        baseline_json: Option<String>,
    },
    /// Verify a Tailnet-Lock Ed25519 signed remote command envelope.
    VerifyDeviceSig {
        /// SignedRemoteCommand JSON (reads stdin if omitted).
        #[arg(long)]
        command_json: Option<String>,
        /// JSON map of `{ "device_id": "<64-char hex pubkey>" }`.
        #[arg(long)]
        pinned_keys_json: String,
        /// Unix timestamp override (defaults to current wall clock).
        #[arg(long)]
        now: Option<i64>,
        /// Replay window in seconds (clamped to <= 300).
        #[arg(long, default_value_t = DEFAULT_REPLAY_WINDOW_SECS)]
        replay_window: i64,
        /// Optional JSON array of `[device_id, nonce, timestamp]` already-seen nonces.
        #[arg(long)]
        seen_nonces_json: Option<String>,
    },
    /// Verify an append-only SHA-256 hash-chained JSONL audit log.
    VerifyAuditLog {
        /// Path to the JSONL audit log file.
        path: PathBuf,
    },
    /// Run the long-lived localhost zero-knowledge egress and credential-injection proxy daemon.
    Proxy {
        /// Localhost port on 127.0.0.1 to listen on (0 picks an ephemeral port).
        #[arg(long, default_value_t = 0)]
        port: u16,
        /// Path to the 0o600 Unix domain control socket for authenticated host commands.
        #[arg(long)]
        control_socket: PathBuf,
        /// Additional allowed egress domains to pre-populate alongside the default allowlist.
        #[arg(long = "allow-domain")]
        allow_domains: Vec<String>,
        /// Parent process PID to monitor; daemon self-terminates cleanly if the parent exits.
        #[arg(long)]
        parent_pid: Option<u32>,
    },
}

fn main() -> ExitCode {
    let cli = Cli::parse();
    match dispatch(cli.command) {
        Ok(code) => code,
        Err(msg) => {
            let err_json = json!({ "ok": false, "error": msg });
            eprintln!("{err_json}");
            ExitCode::FAILURE
        }
    }
}

fn dispatch(cmd: Commands) -> Result<ExitCode, String> {
    match cmd {
        #[cfg(unix)]
        Commands::GithubCli { args } => github_cli_client::run(&args),
        Commands::IssueToken {
            authority_json,
            root_key_hex,
            seal,
        } => {
            let raw = read_arg_or_stdin(authority_json)?;
            let authority: AuthorityBlock =
                serde_json::from_str(&raw).map_err(|e| format!("invalid authority JSON: {e}"))?;
            let (root_key, generated) = match root_key_hex {
                Some(hex_key) => (
                    RootKeyPair::from_secret_hex(&hex_key).map_err(|e| e.to_string())?,
                    false,
                ),
                None => (RootKeyPair::generate(), true),
            };
            let mut token =
                CapabilityToken::issue(authority, &root_key).map_err(|e| e.to_string())?;
            if seal {
                token = token.seal().map_err(|e| e.to_string())?;
            }
            let encoded = token.encode().map_err(|e| e.to_string())?;
            let mut out = json!({
                "token_id": token.token_id(),
                "token": encoded,
                "root_public_key_hex": root_key.public_key_hex(),
            });
            if generated {
                out["generated_root_key_hex"] = json!(root_key.secret_hex().as_str());
            }
            println!("{}", serde_json::to_string_pretty(&out).unwrap());
            Ok(ExitCode::SUCCESS)
        }
        Commands::AttenuateToken {
            token,
            attenuation_json,
            seal,
        } => {
            let raw = read_arg_or_stdin(attenuation_json)?;
            let att: AttenuationBlock =
                serde_json::from_str(&raw).map_err(|e| format!("invalid attenuation JSON: {e}"))?;
            let parsed = CapabilityToken::decode(&token).map_err(|e| e.to_string())?;
            let mut attenuated = parsed.attenuate(att).map_err(|e| e.to_string())?;
            if seal {
                attenuated = attenuated.seal().map_err(|e| e.to_string())?;
            }
            let encoded = attenuated.encode().map_err(|e| e.to_string())?;
            let out = json!({
                "token_id": attenuated.token_id(),
                "token": encoded,
            });
            println!("{}", serde_json::to_string_pretty(&out).unwrap());
            Ok(ExitCode::SUCCESS)
        }
        Commands::VerifyToken {
            token,
            root_public_key_hex,
            now,
            revoked_ids,
        } => {
            let parsed = CapabilityToken::decode(&token).map_err(|e| e.to_string())?;
            let root_pub =
                parse_verifying_key_hex(&root_public_key_hex).map_err(|e| e.to_string())?;
            let ts = now.unwrap_or_else(unix_now);
            let revoked: BTreeSet<String> = revoked_ids.into_iter().collect();
            let envelope = parsed
                .verify(&root_pub, ts, &revoked)
                .map_err(|e| e.to_string())?;
            println!("{}", serde_json::to_string_pretty(&envelope).unwrap());
            Ok(ExitCode::SUCCESS)
        }
        Commands::CheckExec {
            command,
            policy_json,
        } => {
            let envelope = match policy_json {
                Some(raw) => serde_json::from_str::<EffectiveEnvelope>(&raw)
                    .map_err(|e| format!("invalid policy JSON: {e}"))?,
                None => default_yolo_envelope(),
            };
            let eval = evaluate_command(&command, &envelope);
            println!("{}", serde_json::to_string_pretty(&eval).unwrap());
            match eval.decision {
                ExecDecision::AllowSilently => Ok(ExitCode::SUCCESS),
                ExecDecision::RequireOwnerApproval { .. } => Ok(ExitCode::from(2)),
                ExecDecision::Deny { .. } => Ok(ExitCode::from(3)),
            }
        }
        Commands::PrintSandboxProfile {
            policy_json,
            platform,
        } => {
            let raw = read_arg_or_stdin(policy_json)?;
            let config = parse_sandbox_config(&raw)?;
            let target = platform.unwrap_or({
                #[cfg(target_os = "linux")]
                {
                    SandboxPlatform::Linux
                }
                #[cfg(not(target_os = "linux"))]
                {
                    SandboxPlatform::Macos
                }
            });
            match target {
                SandboxPlatform::Macos => {
                    let profile = compile_seatbelt_profile(&config).map_err(|e| e.to_string())?;
                    print!("{profile}");
                }
                SandboxPlatform::Linux => {
                    let bwrap_args =
                        build_bwrap_args(&config, "<program>", &[]).map_err(|e| e.to_string())?;
                    let landlock = build_landlock_descriptor(&config);
                    let out = json!({
                        "bwrap_args": bwrap_args,
                        "landlock": landlock,
                    });
                    println!("{}", serde_json::to_string_pretty(&out).unwrap());
                }
            }
            Ok(ExitCode::SUCCESS)
        }
        Commands::Exec {
            policy_json,
            cwd,
            check_ast,
            cmd,
        } => {
            let config = parse_sandbox_config(&policy_json)?;
            if check_ast {
                let envelope = serde_json::from_str::<EffectiveEnvelope>(&policy_json)
                    .unwrap_or_else(|_| envelope_from_sandbox(&config));
                let joined = cmd.join(" ");
                let eval = evaluate_command(&joined, &envelope);
                if !matches!(eval.decision, ExecDecision::AllowSilently) {
                    eprintln!("{}", serde_json::to_string(&eval).unwrap());
                    return Ok(match eval.decision {
                        ExecDecision::RequireOwnerApproval { .. } => ExitCode::from(2),
                        ExecDecision::Deny { .. } => ExitCode::from(3),
                        ExecDecision::AllowSilently => unreachable!(),
                    });
                }
            }
            let program = &cmd[0];
            let args = &cmd[1..];
            let status = run_sandboxed_status(&config, program, args, cwd.as_deref())
                .map_err(|e| e.to_string())?;
            let code = status.code().unwrap_or(1).clamp(0, 255) as u8;
            Ok(ExitCode::from(code))
        }
        #[cfg(target_os = "linux")]
        Commands::RunSandboxEgress { port, cmd } => {
            let status = knotport_guard::sandbox_egress::run_guest(port, &cmd[0], &cmd[1..])
                .map_err(|error| format!("Linux sandbox egress bridge failed: {error}"))?;
            Ok(ExitCode::from(
                status.code().unwrap_or(1).clamp(0, 255) as u8
            ))
        }
        Commands::VerifyMcpPin {
            expected_hash,
            manifest_json,
            baseline_json,
        } => {
            let raw = read_arg_or_stdin(manifest_json)?;
            let observed: McpServerManifest =
                serde_json::from_str(&raw).map_err(|e| format!("invalid manifest JSON: {e}"))?;
            let baseline = match baseline_json {
                Some(b) => Some(
                    serde_json::from_str::<McpServerManifest>(&b)
                        .map_err(|e| format!("invalid baseline JSON: {e}"))?,
                ),
                None => None,
            };

            match expected_hash {
                None => {
                    let hash = compute_manifest_hash(&observed);
                    let out = json!({ "server_id": observed.server_id, "hash": hash });
                    println!("{}", serde_json::to_string_pretty(&out).unwrap());
                    Ok(ExitCode::SUCCESS)
                }
                Some(expected) => {
                    let result = verify_pin(&expected, &observed, baseline.as_ref());
                    println!("{}", serde_json::to_string_pretty(&result).unwrap());
                    match result {
                        PinVerificationResult::Matched { .. } => Ok(ExitCode::SUCCESS),
                        PinVerificationResult::Drifted { .. } => Ok(ExitCode::from(2)),
                    }
                }
            }
        }
        Commands::VerifyDeviceSig {
            command_json,
            pinned_keys_json,
            now,
            replay_window,
            seen_nonces_json,
        } => {
            let raw = read_arg_or_stdin(command_json)?;
            let cmd: SignedRemoteCommand =
                serde_json::from_str(&raw).map_err(|e| format!("invalid command JSON: {e}"))?;
            let pinned: BTreeMap<String, String> = serde_json::from_str(&pinned_keys_json)
                .map_err(|e| format!("invalid pinned keys JSON: {e}"))?;
            let mut cache = NonceCache::new();
            if let Some(seen_raw) = seen_nonces_json {
                let entries: Vec<(String, String, i64)> = serde_json::from_str(&seen_raw)
                    .map_err(|e| format!("invalid seen nonces JSON: {e}"))?;
                for (dev, nonce, ts) in entries {
                    cache.insert_seen(dev, nonce, ts);
                }
            }
            let ts = now.unwrap_or_else(unix_now);
            let verified = verify_remote_command(&cmd, &pinned, ts, replay_window, &mut cache)
                .map_err(|e| e.to_string())?;
            println!("{}", serde_json::to_string_pretty(&verified).unwrap());
            Ok(ExitCode::SUCCESS)
        }
        Commands::VerifyAuditLog { path } => {
            let report = verify_chain(&path).map_err(|e| e.to_string())?;
            println!("{}", serde_json::to_string_pretty(&report).unwrap());
            Ok(ExitCode::SUCCESS)
        }
        Commands::Proxy {
            port,
            control_socket,
            allow_domains,
            parent_pid,
        } => {
            let rt = tokio::runtime::Builder::new_multi_thread()
                .enable_all()
                .build()
                .map_err(|e| format!("failed to build tokio runtime: {e}"))?;
            let result = rt
                .block_on(run_proxy_daemon(
                    port,
                    control_socket,
                    allow_domains,
                    parent_pid,
                ))
                .map_err(|e| e.to_string());
            rt.shutdown_timeout(std::time::Duration::from_millis(250));
            result?;
            Ok(ExitCode::SUCCESS)
        }
    }
}

fn read_arg_or_stdin(arg: Option<String>) -> Result<String, String> {
    if let Some(val) = arg {
        return Ok(val);
    }
    let mut buf = String::new();
    io::stdin()
        .read_to_string(&mut buf)
        .map_err(|e| format!("failed to read stdin: {e}"))?;
    if buf.trim().is_empty() {
        return Err("expected JSON argument or stdin input".into());
    }
    Ok(buf)
}

fn parse_sandbox_config(raw: &str) -> Result<SandboxConfig, String> {
    if let Ok(mut launch) = serde_json::from_str::<launch_roots::LaunchSandbox>(raw) {
        launch.launch_programs.apply(&mut launch.config);
        return Ok(launch.config);
    }
    if let Ok(env) = serde_json::from_str::<EffectiveEnvelope>(raw) {
        return Ok(SandboxConfig::from_envelope(&env));
    }
    Err("policy JSON must be a valid SandboxConfig or EffectiveEnvelope".into())
}

fn default_yolo_envelope() -> EffectiveEnvelope {
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("/tmp"));
    EffectiveEnvelope {
        token_id: "local_default".into(),
        principal_kind: PrincipalKind::Bot,
        bot_id: "local".into(),
        session_id: "local".into(),
        acts_for: ActsFor::Owner,
        profile: SandboxProfile::WorkspaceYolo,
        tainted: false,
        writable_roots: vec![cwd.clone()],
        readable_roots: vec![cwd],
        connectors: BTreeMap::new(),
        allowed_egress_domains: vec![],
        allowed_mcp_servers: vec![],
        max_depth: 4,
        remaining_depth: 4,
        attenuation_count: 0,
        issued_at: 0,
        expires_at: i64::MAX,
    }
}

fn envelope_from_sandbox(cfg: &SandboxConfig) -> EffectiveEnvelope {
    EffectiveEnvelope {
        token_id: "sandbox_policy".into(),
        principal_kind: PrincipalKind::Bot,
        bot_id: "sandbox".into(),
        session_id: "sandbox".into(),
        acts_for: ActsFor::Owner,
        profile: cfg.profile,
        tainted: false,
        writable_roots: cfg.writable_roots.clone(),
        readable_roots: cfg.readable_roots.clone(),
        connectors: BTreeMap::new(),
        allowed_egress_domains: vec![],
        allowed_mcp_servers: vec![],
        max_depth: 4,
        remaining_depth: 4,
        attenuation_count: 0,
        issued_at: 0,
        expires_at: i64::MAX,
    }
}

fn unix_now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}
