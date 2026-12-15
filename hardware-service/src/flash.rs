//! 对已登记工具生成固定参数，工具失败与实际写入结果分开报告。
//! Created on 2026-12-15
//! @author: https://github.com/Linmoqian
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

/// 外部工具和设备枚举边界。调用后的文本只在设备端检查。
pub trait Tools {
    fn invoke(&mut self, args: &[String]) -> Result<(bool, String), &'static str>;
    fn port(&mut self, key: &str) -> Result<String, &'static str>;
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Image {
    address: u32,
    bytes: usize,
    digest: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Profile {
    board: String,
    serial: String,
    uid: String,
    capacity: u32,
    files: Vec<Image>,
}

fn failed(stage: &str, reason: &str) -> Value {
    json!({"state":"failed","stage":stage,"reason":reason})
}

fn stm(profile: &Profile, tools: &mut dyn Tools) -> Value {
    let uid = &profile.uid;
    let serial = &profile.serial;
    if uid.len() != 24
        || !uid.bytes().all(|b| b.is_ascii_hexdigit())
        || !(8..=64).contains(&serial.len())
        || !serial.bytes().all(|b| b.is_ascii_hexdigit())
        || ![524288, 1048576].contains(&profile.capacity)
        || profile.files.len() != 1
        || profile.files[0].address != 0x08000000
    {
        return failed("prepare", "PROFILE_MISMATCH");
    }
    let mut args = [
        "-c",
        "gdb port disabled; tcl port disabled; telnet port disabled",
        "-f",
        "interface/stlink.cfg",
        "-c",
    ]
    .map(str::to_owned)
    .to_vec();
    args.extend([
        format!("adapter serial {serial}"),
        "-c".into(),
        "transport select hla_swd".into(),
        "-f".into(),
        "target/stm32f4x.cfg".into(),
    ]);
    let check = format!(
        r#"init
if {{([lindex [read_memory 0xe0042000 32 1] 0] & 0xfff) != 0x413}} {{error "MCU"}}
if {{[lindex [read_memory 0x1fff7a22 16 1] 0] != {}}} {{error "CAPACITY"}}
set signature ""
foreach word [read_memory 0x1fff7a10 32 3] {{append signature [format %08X $word]}}
if {{$signature ne "{}"}} {{error "IDENTITY"}}
echo YF_IDENTIFIED"#,
        profile.capacity / 1024,
        uid.to_ascii_uppercase()
    );
    let mut probe = args.clone();
    probe.extend(["-c".into(), format!("{check}\nshutdown")]);
    if !matches!(tools.invoke(&probe),Ok((true,text)) if text.lines().any(|line|line.trim()=="YF_IDENTIFIED"))
    {
        return failed("identify", "TARGET_MISMATCH");
    }
    // 首次检查和写入之间可能重新接线。在执行写入的同一个工具会话再次核对。
    args.extend([
        "-c".into(),
        format!(
            r#"{check}
reset init
flash write_image erase image-0.bin 0x08000000 bin
echo YF_WRITTEN
verify_image image-0.bin 0x08000000 bin
echo YF_VERIFIED
reset run
echo YF_RESET
shutdown"#
        ),
    ]);
    let Ok((ok, output)) = tools.invoke(&args) else {
        return json!({"state":"unknown","stage":"write","reason":"TOOL_INTERRUPTED"});
    };
    let mut lines = output.lines();
    for (marker, stage) in [
        ("YF_IDENTIFIED", "identify"),
        ("YF_WRITTEN", "write"),
        ("YF_VERIFIED", "verify"),
        ("YF_RESET", "reset"),
    ] {
        if !lines.any(|line| line.trim() == marker) {
            return failed(stage, "STAGE_UNCONFIRMED");
        }
    }
    if !ok {
        return failed("reset", "TOOL_FAILED");
    }
    json!({"state":"succeeded","stage":"reset","verified":true})
}

/// 自上次传输后重新检查每个字节和地址，任何不一致均不启动外部工具。
pub fn execute(request: Value, bytes: &[Vec<u8>], tools: &mut dyn Tools) -> Value {
    let Ok(profile) = serde_json::from_value::<Profile>(request) else {
        return failed("prepare", "INVALID_PROFILE");
    };
    let mut end = if profile.board == "STM32F407" {
        0x08000000u64
    } else {
        0
    };
    let max = end + u64::from(profile.capacity);
    if profile.files.len() != bytes.len() || bytes.is_empty() {
        return failed("prepare", "MISSING_IMAGE");
    }
    for (image, data) in profile.files.iter().zip(bytes) {
        let address = u64::from(image.address);
        if address < end
            || data.is_empty()
            || data.len() != image.bytes
            || address + data.len() as u64 > max
            || format!("{:x}", Sha256::digest(data)) != image.digest
        {
            return failed("prepare", "IMAGE_MISMATCH");
        }
        end = address + data.len() as u64;
    }
    match profile.board.as_str() {
        "STM32F407" => stm(&profile, tools),
        "ESP32-S3" => esp(&profile, tools),
        _ => failed("prepare", "INVALID_PROFILE"),
    }
}

fn esp(profile: &Profile, tools: &mut dyn Tools) -> Value {
    if profile.serial.len() != 64
        || !profile.serial.bytes().all(|b| b.is_ascii_hexdigit())
        || profile.uid.len() != 17
        || !profile
            .uid
            .split(':')
            .all(|s| s.len() == 2 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        || !(3..=8).contains(&profile.files.len())
        || profile.files[0].address != 0
        || profile
            .files
            .iter()
            .any(|file| !file.address.is_multiple_of(4096))
        || !profile.capacity.is_power_of_two()
        || !(0x100000..=0x1000000).contains(&profile.capacity)
    {
        return failed("prepare", "PROFILE_MISMATCH");
    }
    let Ok(port) = tools.port(&profile.serial) else {
        return failed("identify", "DEVICE_MISMATCH");
    };
    if !port
        .strip_prefix("COM")
        .is_some_and(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
    {
        return failed("identify", "DEVICE_MISMATCH");
    }
    let base = ["--chip", "esp32s3", "--port", &port].map(str::to_owned);
    let mut identify = base.to_vec();
    identify.extend(["--after", "no-reset", "read-mac"].map(str::to_owned));
    let matched = matches!(tools.invoke(&identify),Ok((true,text)) if text.lines().any(|line| {
        line.trim().strip_prefix("MAC:").is_some_and(|mac|mac.trim().eq_ignore_ascii_case(&profile.uid))
    }));
    if !matched {
        return failed("identify", "TARGET_MISMATCH");
    }
    for (stage, after, command) in [
        ("write", "no-reset", "write-flash"),
        ("verify", "hard-reset", "verify-flash"),
    ] {
        if tools.port(&profile.serial).as_ref() != Ok(&port) {
            return failed(stage, "DEVICE_MISMATCH");
        }
        let mut args = base.to_vec();
        args.extend(["--after", after, command].map(str::to_owned));
        for (n, file) in profile.files.iter().enumerate() {
            args.extend([format!("{:#x}", file.address), format!("image-{n}.bin")]);
        }
        match tools.invoke(&args) {
            Ok((true, _)) => (),
            Ok((false, _)) => return failed(stage, "TOOL_FAILED"),
            Err(_) => return json!({"state":"unknown","stage":stage,"reason":"TOOL_INTERRUPTED"}),
        }
    }
    if tools.port(&profile.serial).as_ref() != Ok(&port) {
        return failed("restore", "DEVICE_MISMATCH");
    }
    json!({"state":"succeeded","stage":"reset","verified":true})
}
