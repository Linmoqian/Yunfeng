//! 通过私有标准流处理本机 Server 请求。
//! Created on 2026-12-15
//! @author: https://github.com/Linmoqian
use serde_json::{json, Value};
use std::io::{self, BufRead, Read, Write};

const LIMIT: u64 = 64 * 1024;

fn handle(input: Value, ready: &mut bool) -> Value {
    let id = &input["id"];
    if !id.as_str().is_some_and(|s| {
        (1..=96).contains(&s.len())
            && s.bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"-._:".contains(&c))
    }) || !input["action"].is_string()
    {
        return json!({"id":null,"error":"INVALID_REQUEST"});
    }
    if input["action"] == "hello" {
        *ready = input["protocol"] == 1;
        if !*ready {
            return json!({"id":id,"error":"PROTOCOL_MISMATCH","supported":1});
        }
        return json!({"id": id, "result": {
            "protocol": 1, "version": env!("CARGO_PKG_VERSION"), "capabilities": []
        }});
    }
    json!({"id": id, "error": if *ready {"UNSUPPORTED"} else {"HELLO_REQUIRED"}})
}

fn main() -> io::Result<()> {
    let mut out = io::stdout().lock();
    let mut ready = false;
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
        let response = if size as u64 > LIMIT {
            if !frame.ends_with(b"\n") {
                stdin.skip_until(b'\n')?;
            }
            json!({"id":null,"error":"FRAME_TOO_LARGE"})
        } else if !frame.ends_with(b"\n") {
            // 管道断开留下的不完整指令不可执行。
            break;
        } else {
            match serde_json::from_slice(&frame) {
                Ok(input) => handle(input, &mut ready),
                Err(_) => json!({"id":null, "error":"INVALID_REQUEST"}),
            }
        };
        writeln!(out, "{response}")?;
        out.flush()?;
    }
    Ok(())
}
