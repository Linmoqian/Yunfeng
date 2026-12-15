//! 经双向协议验证串口重枚举，不接触真实设备。
//! Created on 2026-12-15
//! @author: https://github.com/Linmoqian
use serde_json::{json, Value};
use std::io::{self, Cursor, Read};
use yunfeng_hardware::{
    serve,
    uart::{Driver, Port},
};

struct Usb(Vec<Port>);
struct Unplugged;
impl Read for Unplugged {
    fn read(&mut self, _: &mut [u8]) -> io::Result<usize> {
        Err(io::ErrorKind::BrokenPipe.into())
    }
}

struct Chunks(std::collections::VecDeque<Vec<u8>>);
impl Read for Chunks {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let next = self.0.pop_front().unwrap_or_default();
        buf[..next.len()].copy_from_slice(&next);
        Ok(next.len())
    }
}

impl Driver for Usb {
    fn ports(&mut self) -> io::Result<Vec<Port>> {
        Ok(self.0.iter().map(|p| port(&p.name, &p.identity)).collect())
    }
    fn open(&mut self, port: &Port, baud: u32) -> io::Result<Box<dyn Read>> {
        if port.name == "COM6" {
            return Ok(Box::new(Unplugged));
        }
        if port.name == "COM8" {
            return Ok(Box::new(Chunks((0..260).map(|_| vec![0x41]).collect())));
        }
        if port.name != "COM9" || baud != 115200 {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        Ok(Box::new(Chunks(
            [
                vec![0xe5, 0x90],
                vec![0xaf, 0xe5, 0x8a, 0xa8],
                vec![0xff, 0x0a],
            ]
            .into(),
        )))
    }
}

fn port(name: &str, id: &str) -> Port {
    Port {
        name: name.into(),
        identity: id.into(),
        location: "HUB-2".into(),
    }
}

fn request(ports: Vec<Port>, extra: &[Value]) -> Vec<Value> {
    static SAME_CHANNEL: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _single = SAME_CHANNEL.lock().unwrap();
    let mut messages = vec![
        json!({"id":"h","action":"hello","protocol":1}),
        json!({"id":"b","action":"bind","bindings":[{"resource":"uart","physical":"3a7ba92a9aa5c54c338613491ae4691e3d8a95216fd9463593c8baf5be009ef4"}]}),
        json!({"id":"run","action":"reserve","resource":"uart","ttlMs":5000}),
        json!({"id":"run","action":"uart.open","resource":"uart","baud":115200}),
    ];
    messages.extend_from_slice(extra);
    let lines: String = messages.into_iter().map(|v| v.to_string() + "\n").collect();
    let mut out = Vec::new();
    serve(Cursor::new(lines), &mut out, Usb(ports)).unwrap();
    let replies: Vec<Value> = String::from_utf8(out)
        .unwrap()
        .lines()
        .map(|s| serde_json::from_str(s).unwrap())
        .collect();
    assert_eq!(replies[2]["result"]["state"], "reserved");
    replies[3..].to_vec()
}

#[test]
fn follows_identity_to_new_port_instead_of_opening_replacement() {
    let replies = request(
        vec![port("COM1", "REPLACEMENT"), port("COM9", "USB-001")],
        &[json!({"id":"run","action":"release","resource":"uart"})],
    );
    assert_eq!(
        replies[0],
        json!({"id":"run","result":{"state":"connected","baud":115200}})
    );
    assert_eq!(replies[1]["result"]["state"], "released");
}

#[test]
fn distinguishes_replaced_ambiguous_and_occupied_devices() {
    for (ports, code) in [
        (vec![port("COM9", "REPLACEMENT")], "DEVICE_MISMATCH"),
        (
            vec![port("COM9", "USB-001"), port("COM5", "USB-001")],
            "DEVICE_AMBIGUOUS",
        ),
        (vec![port("COM7", "USB-001")], "RESOURCE_BUSY"),
        (vec![], "DEVICE_ABSENT"),
    ] {
        assert_eq!(request(ports, &[])[0]["error"], code);
    }
}

#[test]
fn lists_current_port_and_binding_digest_without_serial_or_location() {
    let replies = request(
        vec![port("COM9", "USB-001")],
        &[json!({"id":"scan","action":"uart.list"})],
    );
    assert_eq!(
        replies[1],
        json!({"id":"scan","result":{"ports":[{"port":"COM9","fingerprint":"3a7ba92a9aa5c54c338613491ae4691e3d8a95216fd9463593c8baf5be009ef4"}]}})
    );
}

fn read(after: u64) -> Value {
    json!({"id":"run","action":"uart.read","resource":"uart","after":after})
}

#[test]
fn split_utf8_keeps_raw_evidence_and_replays_without_decoding_twice() {
    let replies = request(
        vec![port("COM9", "USB-001")],
        &[read(0), read(0), read(0), read(0), read(2)],
    );
    let snapshot = &replies[3]["result"];
    assert_eq!(snapshot["cursor"], 3);
    assert_eq!(snapshot["gap"], 0);
    let rows = snapshot["rows"].as_array().unwrap();
    assert_eq!(rows[0]["seq"], 1);
    assert_eq!(rows[0]["hex"], "e590");
    assert_eq!(rows[0]["text"], "");
    assert_eq!(rows[1]["hex"], "afe58aa8");
    assert_eq!(rows[1]["text"], "启动");
    assert_eq!(rows[2]["hex"], "ff0a");
    assert_eq!(rows[2]["text"], "�\n");
    assert!(rows[2]["timeUs"].as_u64().unwrap() >= rows[0]["timeUs"].as_u64().unwrap());
    assert_eq!(snapshot, &replies[4]["result"]);
    assert_eq!(replies[5]["result"]["rows"], json!([rows[2]]));
}

#[test]
fn slow_subscriber_sees_overwrite_gap_and_cannot_read_a_released_capture() {
    let mut commands = vec![json!({"action":"inspect","resource":"uart","id":"run"}); 260];
    commands.extend([
        read(0),
        read(261),
        json!({"action":"uart.read","resource":"uart","id":"other","after":0}),
        json!({"action":"release","resource":"uart","id":"run"}),
        read(0),
    ]);
    let replies = request(vec![port("COM8", "USB-001")], &commands);
    let batch = &replies[261]["result"];
    assert_eq!(batch["gap"], 4);
    assert_eq!(batch["rows"][0]["seq"], 5);
    assert_eq!(batch["cursor"], 8);
    assert_eq!(replies[262]["error"], "INVALID_CURSOR");
    assert_eq!(replies[263]["error"], "NOT_OWNER");
    assert_eq!(replies[265]["error"], "NOT_OWNER");
}

#[test]
fn disconnect_requires_a_new_lease_instead_of_reopening_in_place() {
    let replies = request(
        vec![port("COM6", "USB-001")],
        &[
            read(0),
            json!({"id":"run","action":"uart.open","resource":"uart","baud":115200}),
            json!({"id":"run","action":"release","resource":"uart"}),
        ],
    );
    assert_eq!(replies[1]["result"]["disconnected"], true);
    assert_eq!(replies[2]["error"], "UART_DISCONNECTED");
    assert_eq!(replies[3]["result"]["state"], "released");
}
