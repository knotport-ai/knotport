use std::{env, fs::OpenOptions, io};

fn main() -> io::Result<()> {
    let mut args = env::args_os().skip(1);
    let write = args.next().unwrap() == "write";
    OpenOptions::new()
        .read(!write)
        .write(write)
        .create(write)
        .open(args.next().unwrap())?;
    Ok(())
}
