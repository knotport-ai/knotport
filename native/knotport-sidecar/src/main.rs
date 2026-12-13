use std::env;
use std::process::ExitCode;

fn main() -> ExitCode {
    let subcommand = env::args().nth(1);
    match subcommand.as_deref() {
        None | Some("watch") => match knotport_fs_watch::run_watch_loop() {
            Ok(()) => ExitCode::SUCCESS,
            Err(err) => {
                eprintln!("[knotport-sidecar] fatal: {err}");
                ExitCode::FAILURE
            }
        },
        Some("--version") | Some("-V") => {
            println!("knotport-sidecar {}", env!("CARGO_PKG_VERSION"));
            ExitCode::SUCCESS
        }
        Some(other) => {
            eprintln!("[knotport-sidecar] unknown subcommand: {other}");
            ExitCode::FAILURE
        }
    }
}
