mod resources;
use knotportd_rs::bench::{self, BenchConfig};
use knotportd_rs::daemon;
use std::env;
use std::path::PathBuf;
use std::process::ExitCode;

#[tokio::main]
async fn main() -> ExitCode {
    let args: Vec<String> = env::args().collect();
    match args.get(1).map(String::as_str) {
        Some("--version") | Some("-V") => {
            println!("knotportd-rs {}", env!("CARGO_PKG_VERSION"));
            ExitCode::SUCCESS
        }
        Some("resources") => match resources::run(&args[2..]) {
            Ok(()) => ExitCode::SUCCESS,
            Err(err) => {
                eprintln!("[knotportd-rs] resources failed: {err}");
                ExitCode::FAILURE
            }
        },
        Some("serve") => {
            let mut db_path: Option<PathBuf> = None;
            let mut i = 2;
            while i < args.len() {
                if args[i] == "--db" && i + 1 < args.len() {
                    db_path = Some(PathBuf::from(&args[i + 1]));
                    i += 2;
                } else {
                    i += 1;
                }
            }
            match daemon::run_stdio_daemon(db_path.as_deref()).await {
                Ok(()) => ExitCode::SUCCESS,
                Err(err) => {
                    eprintln!("[knotportd-rs] serve failed: {err}");
                    ExitCode::FAILURE
                }
            }
        }
        Some("bench") => {
            let mut cfg = BenchConfig::default();
            let mut i = 2;
            while i < args.len() {
                match args[i].as_str() {
                    "--json" if i + 1 < args.len() => {
                        cfg.json_out = Some(PathBuf::from(&args[i + 1]));
                        i += 2;
                    }
                    "--worktrees" if i + 1 < args.len() => {
                        if let Ok(n) = args[i + 1].parse() {
                            cfg.worktrees = n;
                        }
                        i += 2;
                    }
                    "--rows" if i + 1 < args.len() => {
                        if let Ok(n) = args[i + 1].parse() {
                            cfg.journal_rows = n;
                        }
                        i += 2;
                    }
                    "--pty-mb" if i + 1 < args.len() => {
                        if let Ok(n) = args[i + 1].parse() {
                            cfg.pty_megabytes = n;
                        }
                        i += 2;
                    }
                    other => {
                        eprintln!("Unknown bench flag: {other}");
                        return ExitCode::FAILURE;
                    }
                }
            }
            match bench::run_benchmarks(cfg).await {
                Ok(_) => ExitCode::SUCCESS,
                Err(err) => {
                    eprintln!("[knotportd-rs] bench failed: {err}");
                    ExitCode::FAILURE
                }
            }
        }
        _ => {
            eprintln!(
                "Usage:\n  knotportd-rs serve --db <path>\n  knotportd-rs bench [--json <out>] [--worktrees 50] [--rows 3200000] [--pty-mb 50]\n  knotportd-rs resources --socket <path> [--workspace <path>] [--lease-dir <path>]\n  knotportd-rs --version"
            );
            ExitCode::FAILURE
        }
    }
}
