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

impl Driver for Usb {
    fn ports(&mut self) -> io::Result<Vec<Port>> {
        Ok(self.0.iter().map(|p| port(&p.name, &p.identity)).collect())
    }
    fn open(&mut self, port: &Port, baud: u32) -> io::Result<Box<dyn Read>> {
        if port.name != "COM9" || baud != 115200 {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        Ok(Box::new(Cursor::new("启动".as_bytes())))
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
