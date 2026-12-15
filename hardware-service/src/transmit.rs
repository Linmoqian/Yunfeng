//! 在独占租约中检查单次模板，禁止周期参数和自动重试。
//! Created on 2026-12-15
//! @author: https://github.com/Linmoqian
use crate::{can, uart};
use serde_json::{json, Value};
use std::time::Instant;

pub(crate) fn send(
    input: &Value,
    key: &str,
    uart: &mut dyn uart::Driver,
    can: &mut dyn can::Driver,
    expires: Instant,
) -> Result<Value, &'static str> {
    let t = &input["template"];
    let invalid = "INVALID_TEMPLATE";
    let hex = t["hex"].as_str().ok_or(invalid)?;
    if input.as_object().is_none_or(|m| m.len() != 4)
        || !(2..=512).contains(&hex.len())
        || !hex.len().is_multiple_of(2)
        || !hex.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err(invalid);
    }
    let bytes = (0..hex.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).map_err(|_| invalid))
        .collect::<Result<Vec<_>, _>>()?;
    let fields = t.as_object().ok_or(invalid)?.len();
    if input["action"] == "uart.send" {
        let baud = t["baud"]
            .as_u64()
            .filter(|n| (300..=4000000).contains(n))
            .ok_or(invalid)?;
        if fields != 2 {
            return Err(invalid);
        }
        if Instant::now() >= expires {
            return Err("LEASE_EXPIRED");
        }
        uart.send_once(key, baud as u32, &bytes)?;
        return Ok(json!({"driverAccepted":true}));
    }
    if fields != 4 || bytes.len() > 8 {
        return Err(invalid);
    }
    let bitrate = t["bitrate"]
        .as_u64()
        .and_then(|n| u32::try_from(n).ok())
        .ok_or(invalid)?;
    let extended = t["extended"].as_bool().ok_or(invalid)?;
    let id = t["canId"]
        .as_u64()
        .filter(|v| *v <= if extended { 0x1fffffff } else { 0x7ff })
        .ok_or(invalid)?;
    let mut bus = can::connect(can, key, bitrate)?;
    if Instant::now() >= expires {
        return Err("LEASE_EXPIRED");
    }
    let outcome = bus.send_once(id as u32, extended, &bytes);
    if !bus.listening() {
        return Err("RESTORE_UNKNOWN");
    }
    outcome?;
    Ok(json!({"driverAccepted":true,"listeningRestored":true}))
}
