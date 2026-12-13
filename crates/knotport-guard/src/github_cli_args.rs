use std::env;
use std::fs::File;
use std::io::{self, Read};
use std::os::unix::process::CommandExt;
use std::process::{Command, ExitCode};

const MAX_ARGUMENT_LENGTH: usize = 65_536;
const BODY_PREFIX: &str = "--body=";

fn read_comment_body(reader: impl Read) -> Result<String, String> {
    let mut bytes = Vec::new();
    reader
        .take((MAX_ARGUMENT_LENGTH * 4 + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| "Could not read the GitHub comment body")?;
    let body = String::from_utf8_lossy(&bytes);
    if body.encode_utf16().count() + BODY_PREFIX.len() > MAX_ARGUMENT_LENGTH {
        return Err("The GitHub comment body exceeds the workspace request limit".into());
    }
    Ok(format!("{BODY_PREFIX}{body}"))
}

pub fn body_file(path: &str) -> Result<String, String> {
    if path == "-" {
        return read_comment_body(io::stdin().lock());
    }
    read_comment_body(File::open(path).map_err(|_| "Could not open the GitHub comment body")?)
}

fn repository_slug(value: &str) -> Option<(&str, &str)> {
    let (owner, name) = value.split_once('/')?;
    if owner.len() > 39
        || name.len() > 100
        || !owner
            .as_bytes()
            .first()
            .is_some_and(u8::is_ascii_alphanumeric)
        || !owner
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        || name.is_empty()
        || matches!(name, "." | "..")
        || !name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"_.-".contains(&byte))
    {
        return None;
    }
    Some((owner, name))
}

pub fn exec_repo_clone(args: &[String]) -> Result<ExitCode, String> {
    let Some((repo, rest)) = args.split_first() else {
        return Err("GitHub clone requires the enrolled repository".into());
    };
    let enrolled = env::var("KNOTPORT_GITHUB_BROKER_REPOSITORY")
        .map_err(|_| "GitHub clone requires the enrolled repository")?;
    const PREFIX: &str = "https://github.com/";
    let repo = if repo
        .get(..PREFIX.len())
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case(PREFIX))
    {
        &repo[PREFIX.len()..]
    } else {
        repo
    };
    let repo = repo.strip_suffix(".git").unwrap_or(repo);
    if repository_slug(&enrolled).is_none() || !enrolled.eq_ignore_ascii_case(repo) {
        return Err("GitHub clone requires the enrolled repository".into());
    }
    let (destination, options) = match rest {
        [] => (None, &[][..]),
        [separator, options @ ..] if separator == "--" => (None, options),
        [destination] if !destination.starts_with('-') => (Some(destination), &[][..]),
        [destination, separator, options @ ..]
            if !destination.starts_with('-') && separator == "--" =>
        {
            (Some(destination), options)
        }
        _ => return Err("Git clone options must follow -- when using gh repo clone".into()),
    };
    let error = Command::new("git")
        .arg("clone")
        .args(options)
        .arg("--")
        .arg(format!("https://github.com/{enrolled}.git"))
        .args(destination)
        .exec();
    Err(format!("Could not execute Git clone: {error}"))
}
