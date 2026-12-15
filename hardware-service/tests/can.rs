//! 从公开协议验证 USB-CAN 监听核验、通道释放和时间戳。
//! Created on 2026-12-15
//! @author: https://github.com/Linmoqian
use serde_json::{json, Value};
use std::io::Cursor;
use yunfeng_hardware::{
    can::{Adapter, Bus, Driver, Frame},
    serve_with_can, uart,
};

struct Usb(bool);
struct Channel(bool, u8);
impl Driver for Usb {
    fn adapters(&mut self) -> Result<Vec<Adapter>, &'static str> {
        Ok(vec![Adapter {
            handle: 81,
            device_id: 42,
            available: true,
        }])
    }
    fn open(&mut self, _: &Adapter, _: u32) -> Result<Box<dyn Bus>, &'static str> {
        Ok(Box::new(Channel(self.0, 0)))
    }
}
impl Bus for Channel {
    fn send_once(&mut self, id: u32, extended: bool, data: &[u8]) -> Result<(), &'static str> {
        assert_eq!((id, extended, data), (291, false, &[1, 2][..]));
        Ok(())
    }
    fn listening(&self) -> bool {
        self.0
    }
    fn read(&mut self) -> Result<Option<Frame>, &'static str> {
        self.1 += 1;
        if self.1 > 2 {
            return Err("CAN_BUS_OFF");
        }
        Ok(Some(Frame {
            can_id: 0x123,
            extended: self.1 == 2,
            rtr: false,
            dlc: 2,
            data: [self.1, 0xfe, 0, 0, 0, 0, 0, 0],
            device_us: 1000 + u64::from(self.1),
        }))
    }
}
fn call(ready: bool, mut commands: Vec<Value>) -> Vec<Value> {
    let mut requests = vec![
        json!({"action":"hello","id":"hello","protocol":1}),
        json!({"action":"can.list","id":"list"}),
        json!({"action":"bind","id":"bind","bindings":[{"resource":"bus","physical":yunfeng_hardware::can::fingerprint(42)}]}),
        json!({"action":"reserve","id":"run","resource":"bus","ttlMs":10000}),
        json!({"action":"can.open","id":"run","resource":"bus","bitrate":500000}),
    ];
    requests.append(&mut commands);
    let lines: String = requests.iter().map(|v| v.to_string() + "\n").collect();
    let mut out = Vec::new();
    serve_with_can(Cursor::new(lines), &mut out, uart::Platform, Usb(ready)).unwrap();
    String::from_utf8(out)
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect()
}
#[test]
fn listen_must_be_confirmed_and_released() {
    let rejected = call(false, vec![]);
    assert_eq!(rejected[4]["error"], "LISTEN_UNCONFIRMED");
    let result = call(
        true,
        vec![
            json!({"action":"release","id":"run","resource":"bus"}),
            json!({"action":"reserve","id":"next","resource":"bus","ttlMs":10000}),
            json!({"action":"can.open","id":"next","resource":"bus","bitrate":500000}),
        ],
    );
    assert_eq!(result[1]["result"]["adapters"][0]["deviceId"], 42);
    assert_eq!(result[4]["result"]["state"], "listening");
    assert_eq!(result[7]["result"]["state"], "listening");
    let samples = call(
        true,
        vec![json!({"action":"can.read","id":"run","resource":"bus","after":0})],
    );
    let batch = &samples[5]["result"];
    assert_eq!(batch["cursor"], 2);
    assert_eq!(batch["rows"][0]["frame"]["extended"], false);
    assert_eq!(batch["rows"][1]["frame"]["extended"], true);
    assert_eq!(batch["rows"][1]["frame"]["canId"], 291);
    assert_eq!(batch["rows"][1]["frame"]["deviceUs"], 1002);
    assert_eq!(batch["rows"][1]["hex"], "02fe");
    assert_eq!(batch["error"], "CAN_BUS_OFF");
    let request = json!({"action":"can.send","id":"tx","resource":"bus","template":{"bitrate":500000,"canId":291,"extended":false,"hex":"0102"}});
    let tx = call(
        true,
        vec![
            request.clone(),
            json!({"action":"release","id":"run","resource":"bus"}),
            json!({"action":"reserve","id":"tx","resource":"bus","ttlMs":5000}),
            request.clone(),
            request,
        ],
    );
    assert_eq!(tx[5]["error"], "NOT_OWNER");
    assert_eq!(tx[8]["result"]["driverAccepted"], true);
    assert_eq!(tx[8]["result"]["listeningRestored"], true);
    assert_eq!(tx[9]["error"], "ALREADY_ATTEMPTED");
}
