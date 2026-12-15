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

const BINDINGS: &str = r#"{"id":"bind1","action":"bind","bindings":[{"resource":"serial-a","physical":"usb:fixture:1"},{"resource":"loader","physical":"usb:fixture:1"},{"resource":"serial-b","physical":"usb:fixture:2"}]}
"#;

fn reserve(id: &str, resource: &str, ttl: u64) -> String {
    format!(
        "{}\n",
        serde_json::json!({"action":"reserve","id":id,"resource":resource,"ttlMs":ttl})
    )
}

#[test]
fn aliases_of_one_channel_contend_but_another_channel_stays_free() {
    let input = HELLO.to_owned()
        + &BINDINGS.replace("fixture", "aliases")
        + &reserve("capture", "serial-a", 5000)
        + &reserve("flash", "loader", 5000)
        + &reserve("other", "serial-b", 5000);
    let replies = exchange(&input);
    assert_eq!(replies[2]["result"]["state"], "reserved");
    assert_eq!(replies[3]["error"], "RESOURCE_BUSY");
    assert_eq!(replies[3]["owner"], "capture");
    assert_eq!(replies[3]["next"], "wait_for_release");
    assert_eq!(replies[4]["result"]["state"], "reserved");
}

fn release(id: &str, resource: &str) -> String {
    format!(
        "{}\n",
        serde_json::json!({"action":"release","id":id,"resource":resource})
    )
}

#[test]
fn only_the_owner_can_release_and_a_late_release_cannot_evict_the_next_operation() {
    let input = HELLO.to_owned()
        + &BINDINGS.replace("fixture", "release")
        + &reserve("capture", "serial-a", 5000)
        + &release("other", "loader")
        + &release("capture", "serial-a")
        + &reserve("flash", "loader", 5000)
        + &release("capture", "serial-a")
        + &reserve("third", "serial-a", 5000);
    let replies = exchange(&input);
    assert_eq!(replies[3]["error"], "NOT_OWNER");
    assert_eq!(replies[4]["result"]["state"], "released");
    assert_eq!(replies[5]["result"]["state"], "reserved");
    assert_eq!(replies[6]["error"], "NOT_OWNER");
    assert_eq!(replies[7]["owner"], "flash");
}

struct Session {
    child: std::process::Child,
    output: std::io::BufReader<std::process::ChildStdout>,
}

impl Session {
    fn new(scope: &str) -> Self {
        let mut child = Command::new(env!("CARGO_BIN_EXE_yunfeng-hardware"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let output = std::io::BufReader::new(child.stdout.take().unwrap());
        let mut session = Self { child, output };
        assert_eq!(session.send(HELLO)["result"]["protocol"], 1);
        let key = format!("fixture-{}-{scope}", std::process::id());
        assert_eq!(
            session.send(&BINDINGS.replace("fixture", &key))["result"]["bound"],
            3
        );
        session
    }

    fn send(&mut self, input: &str) -> Value {
        use std::io::BufRead;
        self.child
            .stdin
            .as_mut()
            .unwrap()
            .write_all(input.as_bytes())
            .unwrap();
        let mut response = String::new();
        self.output.read_line(&mut response).unwrap();
        serde_json::from_str(&response).unwrap()
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        self.child.stdin.take();
        self.child.wait().unwrap();
    }
}

#[test]
fn another_service_waits_for_process_exit_before_reserving_the_same_channel() {
    let mut first = Session::new("exit");
    let mut second = Session::new("exit");
    assert_eq!(
        first.send(&reserve("a", "serial-a", 10000))["result"]["state"],
        "reserved"
    );
    assert_eq!(
        second.send(&reserve("b", "loader", 10000))["error"],
        "RESOURCE_BUSY"
    );
    first.child.kill().unwrap();
    drop(first);
    assert_eq!(
        second.send(&reserve("c", "loader", 10000))["result"]["state"],
        "reserved"
    );
}

#[test]
fn lease_timeout_frees_an_idle_service_without_a_followup_request() {
    let mut first = Session::new("timeout");
    let mut second = Session::new("timeout");
    assert_eq!(
        first.send(&reserve("a", "serial-a", 100))["result"]["state"],
        "reserved"
    );
    std::thread::sleep(std::time::Duration::from_millis(350));
    assert_eq!(
        second.send(&reserve("b", "loader", 5000))["result"]["state"],
        "reserved"
    );
    assert_eq!(first.send(&release("a", "serial-a"))["error"], "NOT_OWNER");
}

#[test]
fn ambiguous_binding_and_wrong_resource_cannot_bypass_a_reservation() {
    let registry = BINDINGS.replace("fixture", "validation");
    let input = HELLO.to_owned()
        + &registry.replace("loader", "serial-a")
        + &registry
        + &reserve("unbound", "missing", 100)
        + &reserve("invalid", "serial-b", 0)
        + &reserve("capture", "serial-b", 5000)
        + &registry.replace("validation", "different")
        + &reserve("flash", "serial-b", 5000);
    let replies = exchange(&input);
    assert_eq!(replies[1]["error"], "INVALID_BINDINGS");
    assert_eq!(replies[2]["result"]["bound"], 3);
    assert_eq!(replies[3]["error"], "RESOURCE_UNKNOWN");
    assert_eq!(replies[4]["error"], "INVALID_REQUEST");
    assert_eq!(replies[5]["result"]["state"], "reserved");
    assert_eq!(replies[6]["error"], "INVALID_BINDINGS");
    assert_eq!(replies[7]["owner"], "capture");
}

#[test]
fn query_distinguishes_a_current_reservation_from_an_expired_one() {
    let mut service = Session::new("inspect");
    let inspect = "{\"id\":\"owner\",\"action\":\"inspect\",\"resource\":\"loader\"}\n";
    assert_eq!(
        service.send(&reserve("owner", "serial-a", 300))["result"]["state"],
        "reserved"
    );
    assert_eq!(service.send(inspect)["result"]["state"], "reserved");
    std::thread::sleep(std::time::Duration::from_millis(400));
    assert_eq!(service.send(inspect)["result"]["state"], "not_held");
}

#[test]
fn uart_rejects_caller_port_even_for_lease_owner() {
    let input = HELLO.to_owned() + &BINDINGS.replace("fixture","uart-port")
        + &reserve("capture","serial-a",5000)
        + "{\"action\":\"uart.open\",\"id\":\"capture\",\"resource\":\"serial-a\",\"baud\":115200,\"port\":\"COM5\"}\n";
    assert_eq!(exchange(&input)[3]["error"], "INVALID_REQUEST");
}

#[cfg(windows)]
#[test]
fn windows_lists_ports_without_opening_or_disclosing_devices() {
    let replies = exchange(&(HELLO.to_owned() + "{\"id\":\"scan\",\"action\":\"uart.list\"}\n"));
    let Some(ports) = replies[1]["result"]["ports"].as_array() else {
        panic!("enumeration failed: {}", replies[1]["error"]);
    };
    assert!(ports.len() <= 128);
    for port in ports {
        assert!(port["port"].as_str().is_some_and(|v| v.starts_with("COM")));
        assert!(
            port["fingerprint"].is_null()
                || port["fingerprint"].as_str().is_some_and(|v| v.len() == 64)
        );
    }
    assert!(replies[0]["result"]["capabilities"]
        .as_array()
        .unwrap()
        .iter()
        .any(|v| v == "uart.list"));
}
