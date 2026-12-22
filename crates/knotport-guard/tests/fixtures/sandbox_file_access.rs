use std::{
    env,
    fs::OpenOptions,
    io::{self, Read, Write},
    net::TcpStream,
};

fn main() -> io::Result<()> {
    let mut args = env::args_os().skip(1);
    let mode = args.next().unwrap();
    let target = args.next().unwrap();
    if mode == "direct" || mode == "proxied" {
        let host = target.into_string().unwrap();
        let address = if mode == "proxied" {
            env::var("HTTP_PROXY").unwrap().replace("http://", "")
        } else {
            host.clone()
        };
        let mut stream = TcpStream::connect(address)?;
        write!(stream, "GET http://{host}/ HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n")?;
        let mut reply = String::new();
        stream.read_to_string(&mut reply)?;
        print!("{reply}");
        return Ok(());
    }
    let write = mode == "write";
    OpenOptions::new()
        .read(!write)
        .write(write)
        .create(write)
        .open(target)?;
    Ok(())
}
