//! 通过独立进程的标准流验证硬件服务协议和退出行为。
//! Created on 2026-12-15
//! @author: https://github.com/Linmoqian
use serde_json::Value;
use std::io::Write;
use std::process::{Command, Stdio};

fn exchange(input: &str) -> Vec<Value> {
    let mut child = Command::new(env!("CARGO_BIN_EXE_yunfeng-hardware"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(input.as_bytes())
        .unwrap();
    let output = child.wait_with_output().unwrap();
    assert!(output.status.success());
    String::from_utf8(output.stdout)
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect()
}

const HELLO: &str = "{\"id\":\"op1\",\"action\":\"hello\",\"protocol\":1}\n";

#[test]
fn handshake_identifies_service_and_supported_operations() {
    let responses = exchange(HELLO);
    assert_eq!(responses.len(), 1);
    let response = &responses[0];
    assert_eq!(response["id"], "op1");
    assert_eq!(response["result"]["protocol"], 1);
    assert_eq!(response["result"]["version"], env!("CARGO_PKG_VERSION"));
    assert!(response["result"]["capabilities"].as_array().is_some());
}

#[test]
fn unsupported_version_is_diagnostic_and_does_not_start_session() {
    let input = HELLO.replace(":1}", ":9}") + "{\"id\":\"next\",\"action\":\"inspect\"}\n" + HELLO;
    let replies = exchange(&input);
    assert_eq!(replies[0]["id"], "op1");
    assert_eq!(replies[0]["error"], "PROTOCOL_MISMATCH");
    assert_eq!(replies[0]["supported"], 1);
    assert_eq!(replies[1]["error"], "HELLO_REQUIRED");
    assert_eq!(replies[2]["result"]["protocol"], 1);
}

#[test]
fn rejected_frames_are_bounded_and_do_not_corrupt_the_next_request() {
    let oversized = " ".repeat(70_000) + HELLO;
    let replies = exchange(&(oversized + "bad\n{\"action\":\"hello\",\"protocol\":1}\n" + HELLO));
    assert_eq!(replies.len(), 4);
    assert_eq!(replies[0]["error"], "FRAME_TOO_LARGE");
    assert_eq!(replies[1]["error"], "INVALID_REQUEST");
    assert_eq!(replies[2]["error"], "INVALID_REQUEST");
    assert_eq!(replies[3]["result"]["protocol"], 1);
}
