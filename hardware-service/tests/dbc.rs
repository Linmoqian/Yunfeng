//! 从公开 DBC 解码结果检验帧类型、位序、负数和无法判定的帧。
//! Created on 2026-12-15
//! @author: https://github.com/Linmoqian
use yunfeng_hardware::{can::Frame, dbc::Database};
const DBC: &str = r#"VERSION "bench-7"
BO_ 291 Speed: 2 Node
 SG_ Rate : 0|16@1- (0.5,1) [-100|100] "rpm" Node
BO_ 2147483939 Temp: 2 Node
 SG_ Temp : 7|12@0- (0.25,-1) [-100|100] "C" Node
BO_ 292 Page: 2 Node
 SG_ Mixed m0 : 0|8@1+ (1,0) [0|255] "" Node
"#;
#[test]
fn signed_signals_and_unsupported_frames() {
    let db = Database::parse("bench.dbc", DBC).unwrap();
    let mut frame = Frame {
        can_id: 291,
        extended: false,
        rtr: false,
        device_us: 1234,
        dlc: 2,
        data: [0xfc, 0xff, 0, 0, 0, 0, 0, 0],
    };
    let decoded = db.decode(&frame);
    assert_eq!(decoded["version"], "bench-7");
    assert_eq!(decoded["source"], "bench.dbc");
    assert_eq!(decoded["digest"].as_str().unwrap().len(), 64);
    assert_eq!(decoded["signals"][0]["unit"], "rpm");
    assert_eq!(decoded["signals"][0]["value"], -1.0);
    frame.extended = true;
    frame.data = [0xff, 0x8f, 0, 0, 0, 0, 0, 0];
    assert_eq!(db.decode(&frame)["signals"][0]["value"], -3.0);
    frame.dlc = 1;
    assert_eq!(db.decode(&frame)["reason"], "LENGTH_MISMATCH");
    frame.extended = false;
    frame.can_id = 292;
    frame.dlc = 2;
    assert_eq!(db.decode(&frame)["reason"], "UNSUPPORTED_DEFINITION");
    frame.can_id = 999;
    assert_eq!(db.decode(&frame)["reason"], "UNKNOWN_FRAME");
}
