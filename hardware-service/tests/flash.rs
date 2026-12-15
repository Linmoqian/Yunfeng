//! 验证受控烧录的外部工具边界，所有数据均为合成样例。
//! Created on 2026-12-15
//! @author: https://github.com/Linmoqian
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use yunfeng_hardware::flash::{execute, Tools};

#[derive(Default)]
struct Bench {
    calls: Vec<Vec<String>>,
    outputs: Vec<(bool, String)>,
    port: Option<String>,
}

impl Tools for Bench {
    fn invoke(&mut self, args: &[String]) -> Result<(bool, String), &'static str> {
        self.calls.push(args.to_vec());
        self.outputs.pop().ok_or("TOOL_FAILED")
    }
    fn port(&mut self, _key: &str) -> Result<String, &'static str> {
        self.port.clone().ok_or("DEVICE_ABSENT")
    }
}

fn image(address: u32) -> Value {
    json!({"address":address,"bytes":4,"digest":format!("{:x}",Sha256::digest(b"demo"))})
}

fn fixture() -> Value {
    json!({"board":"STM32F407","serial":"12345678","uid":"00112233445566778899AABB",
        "capacity":1048576,"files":[image(0x08000000)]})
}

#[test]
fn mismatch_never_enters_programming() {
    let mut tools = Bench::default();
    tools
        .outputs
        .push((false, "Error: no matching probe".into()));
    let result = execute(fixture(), &[b"demo".to_vec()], &mut tools);
    assert_eq!(result["state"], "failed");
    assert_eq!(result["stage"], "identify");
    assert_eq!(tools.calls.len(), 1);
    assert!(tools.calls[0]
        .iter()
        .any(|s| s == "adapter serial 12345678"));
    assert!(!tools.calls[0].join(" ").contains("write_image"));
}

#[test]
fn f407_rechecks_uid_before_write_and_requires_verify_and_reset() {
    let mut tools = Bench::default();
    let call = |tools: &mut Bench, log: &str| {
        tools.outputs.push((true, log.into()));
        tools.outputs.push((true, "YF_IDENTIFIED".into()));
        execute(fixture(), &[b"demo".to_vec()], tools)
    };
    let result = call(&mut tools, "YF_IDENTIFIED\nYF_WRITTEN");
    assert_eq!(result["stage"], "verify");
    assert_ne!(result["state"], "succeeded");
    let result = call(
        &mut tools,
        "YF_IDENTIFIED\nYF_WRITTEN\nYF_VERIFIED\nYF_RESET",
    );
    assert_eq!(result["state"], "succeeded");
    let script = tools.calls.last().unwrap().join(" ");
    assert!(
        script.find("00112233445566778899AABB").unwrap()
            < script.find("flash write_image").unwrap()
    );
    assert!(script.contains("verify_image image-0.bin 0x08000000 bin"));
    assert!(script.contains("reset run"));
}

#[test]
fn s3_requires_all_registered_addresses_and_rechecks_channel() {
    let mut tools = Bench {
        port: Some("COM9".into()),
        ..Default::default()
    };
    let mut request = json!({"board":"ESP32-S3","serial":"a".repeat(64),"uid":"02:00:00:00:00:01",
        "capacity":4194304,"files":[image(0),image(0x8000),image(0x10000)]});
    let data = vec![b"demo".to_vec(); 3];
    let output = execute(request.clone(), &data[..2], &mut tools);
    assert_eq!(output["stage"], "prepare");
    let addresses = request["files"].take();
    request["files"] = json!([image(0), image(0x8000), image(0x8000)]);
    assert_eq!(
        execute(request.clone(), &data, &mut tools)["stage"],
        "prepare"
    );
    assert!(tools.calls.is_empty());
    request["files"] = addresses;
    tools.outputs.push((true, "MAC: 02:00:00:00:00:02".into()));
    assert_eq!(
        execute(request.clone(), &data, &mut tools)["stage"],
        "identify"
    );
    assert_eq!(tools.calls.len(), 1);
    tools.outputs.extend([
        (true, "".into()),
        (true, "".into()),
        (true, "MAC: 02:00:00:00:00:01".into()),
    ]);
    let result = execute(request, &data, &mut tools);
    assert_eq!(result["state"], "succeeded");
    assert!(tools.calls[2]
        .join(" ")
        .contains("write-flash 0x0 image-0.bin 0x8000 image-1.bin 0x10000 image-2.bin"));
    assert!(tools.calls[3].join(" ").contains("verify-flash"));
    assert!(tools
        .calls
        .iter()
        .all(|args| args.join(" ").contains("--chip esp32s3 --port COM9")));
}

#[test]
fn isolated_process_rejects_replaced_tool_before_start() {
    use std::io::Write;
    use std::process::{Command, Stdio};
    let image_dir = std::env::temp_dir().join(format!("flash-test-{}", std::process::id()));
    std::fs::create_dir(&image_dir).unwrap();
    std::fs::write(image_dir.join("image-0.bin"), "demo").unwrap();
    let mut child = Command::new(env!("CARGO_BIN_EXE_yunfeng-hardware"))
        .arg("--program")
        .current_dir(&image_dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let request = json!({"profile":fixture(),"tool":std::env::current_exe().unwrap(),"toolDigest":"0".repeat(64),
        "locks":["a".repeat(64)]});
    writeln!(child.stdin.take().unwrap(), "{request}").unwrap();
    let result: Value = serde_json::from_slice(&child.wait_with_output().unwrap().stdout).unwrap();
    std::fs::remove_file(image_dir.join("image-0.bin")).unwrap();
    std::fs::remove_dir(image_dir).unwrap();
    assert_eq!(result["reason"], "COMPONENT_CHANGED");
}
