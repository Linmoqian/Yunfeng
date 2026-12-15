//! 通过私有标准流处理本机 Server 请求。
//! Created on 2026-12-15
//! @author: https://github.com/Linmoqian
mod resources;
use resources::Resources;
use serde_json::{json, Value};
use std::io::{self, BufRead, Read, Write};
use std::sync::mpsc::{self, RecvTimeoutError, SyncSender};

const LIMIT: u64 = 64 * 1024;

fn valid_id(s: &str) -> bool {
    (1..=96).contains(&s.len())
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-._:".contains(&c))
}

fn handle(input: Value, ready: &mut bool, resources: &mut Resources) -> Value {
    let Some(id) = input["id"].as_str().filter(|id| valid_id(id)) else {
        return json!({"id":null,"error":"INVALID_REQUEST"});
    };
    if !input["action"].is_string() {
        return json!({"id":null,"error":"INVALID_REQUEST"});
    }
    if input["action"] == "hello" {
        *ready = input["protocol"] == 1;
        if !*ready {
            return json!({"id":id,"error":"PROTOCOL_MISMATCH","supported":1});
        }
        return json!({"id": id, "result": {
            "protocol": 1, "version": env!("CARGO_PKG_VERSION"), "capabilities": ["resource.reserve","resource.release","resource.inspect"]
        }});
    }
    if !*ready {
        return json!({"id":id,"error":"HELLO_REQUIRED"});
    }
    resources.handle(id, &input)
}

fn read_frames(tx: SyncSender<Result<Value, &'static str>>) -> io::Result<()> {
    let mut stdin = io::stdin().lock();
    let mut frame = Vec::new();
    loop {
        frame.clear();
        let size = stdin
            .by_ref()
            .take(LIMIT + 1)
            .read_until(b'\n', &mut frame)?;
        if size == 0 {
            break;
        }
        let message = if size as u64 > LIMIT {
            if !frame.ends_with(b"\n") {
                stdin.skip_until(b'\n')?;
            }
            Err("FRAME_TOO_LARGE")
        } else if !frame.ends_with(b"\n") {
            // 管道断开留下的不完整指令不可执行。
            break;
        } else {
            serde_json::from_slice(&frame).map_err(|_| "INVALID_REQUEST")
        };
        if tx.send(message).is_err() {
            break;
        }
    }
    Ok(())
}

fn main() -> io::Result<()> {
    // 隔离阻塞读，半帧或空闲管道都不能拖延租约到期。最多预读一条消息。
    let (tx, rx) = mpsc::sync_channel(1);
    let reader = std::thread::Builder::new()
        .name("hardware-input".into())
        .spawn(move || read_frames(tx))?;
    let mut out = io::stdout().lock();
    let mut ready = false;
    let mut resources = Resources::default();
    loop {
        let message = match resources.expire() {
            Some(wait) => match rx.recv_timeout(wait) {
                Ok(message) => message,
                Err(RecvTimeoutError::Timeout) => continue,
                Err(RecvTimeoutError::Disconnected) => break,
            },
            None => match rx.recv() {
                Ok(message) => message,
                Err(_) => break,
            },
        };
        resources.expire();
        let response = match message {
            Ok(input) => handle(input, &mut ready, &mut resources),
            Err(code) => json!({"id":null,"error":code}),
        };
        writeln!(out, "{response}")?;
        out.flush()?;
    }
    reader
        .join()
        .map_err(|_| io::Error::other("hardware input stopped"))?
}
