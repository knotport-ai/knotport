#[cfg(target_os = "macos")]
mod server;

pub fn run(args: &[String]) -> std::io::Result<()> {
    if args == ["--capabilities"] {
        let status = if cfg!(target_os = "macos") {
            "supported"
        } else {
            "unsupported"
        };
        println!(
            "{}",
            serde_json::json!({"v":1,"resourceTelemetry":status,"resourceLeases":status,"birthVerification":knotport_resource::identity::BIRTH_VERIFICATION_SUPPORTED})
        );
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    return server::serve(args);
    #[cfg(not(target_os = "macos"))]
    Err(std::io::Error::new(
        std::io::ErrorKind::Unsupported,
        knotport_resource::ProbeError::Unsupported,
    ))
}
