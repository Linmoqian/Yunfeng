//! 按已配置的 PCAN-USB 设备号定位经典 CAN 通道，监听未经确认时拒绝连接。
//! Created on 2026-12-15
//! @author: https://github.com/Linmoqian
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

pub struct Adapter {
    pub handle: u16,
    pub device_id: u32,
    pub available: bool,
}
pub struct Frame {
    pub can_id: u32,
    pub extended: bool,
    pub rtr: bool,
    pub dlc: u8,
    pub data: [u8; 8],
    pub device_us: u64,
}
pub trait Bus {
    /// 驱动只受理一帧，退出前必须恢复监听并允许调用方复查。
    fn send_once(&mut self, _id: u32, _extended: bool, _data: &[u8]) -> Result<(), &'static str> {
        Err("CAN_UNAVAILABLE")
    }
    fn listening(&self) -> bool;
    fn read(&mut self) -> Result<Option<Frame>, &'static str>;
}
pub trait Driver {
    fn adapters(&mut self) -> Result<Vec<Adapter>, &'static str>;
    fn open(&mut self, adapter: &Adapter, bitrate: u32) -> Result<Box<dyn Bus>, &'static str>;
}
pub struct Platform;
#[cfg(not(windows))]
impl Driver for Platform {
    fn adapters(&mut self) -> Result<Vec<Adapter>, &'static str> {
        Err("PCAN_UNAVAILABLE")
    }
    fn open(&mut self, _: &Adapter, _: u32) -> Result<Box<dyn Bus>, &'static str> {
        Err("PCAN_UNAVAILABLE")
    }
}

/// 只对已分配且唯一的设备号建立绑定，通道句柄会因重新插拔而变化。
pub fn fingerprint(device_id: u32) -> String {
    format!("{:x}", Sha256::digest(format!("PCAN-USB:{device_id}")))
}
fn unique(adapters: &[Adapter], id: u32) -> bool {
    !matches!(id, 0 | 255 | u32::MAX) && adapters.iter().filter(|a| a.device_id == id).count() == 1
}
pub(crate) fn list(driver: &mut dyn Driver, id: &str) -> Value {
    match driver.adapters() {
        Ok(rows) => {
            let devices: Vec<_> = rows
                .iter()
                .map(|a| {
                    json!({"deviceId":a.device_id,"available":a.available,
                "fingerprint":unique(&rows,a.device_id).then(||fingerprint(a.device_id))})
                })
                .collect();
            json!({"id":id,"result":{"adapters":devices}})
        }
        Err(code) => json!({"id":id,"error":code}),
    }
}
pub(crate) fn connect(
    driver: &mut dyn Driver,
    key: &str,
    bitrate: u32,
) -> Result<Box<dyn Bus>, &'static str> {
    if !matches!(bitrate, 125000 | 250000 | 500000 | 1000000) {
        return Err("INVALID_BITRATE");
    }
    let rows = driver.adapters()?;
    let row = rows
        .iter()
        .find(|a| fingerprint(a.device_id) == key)
        .ok_or("DEVICE_MISMATCH")?;
    if !unique(&rows, row.device_id) {
        return Err("DEVICE_AMBIGUOUS");
    }
    if !row.available {
        return Err("RESOURCE_BUSY");
    }
    let bus = driver.open(row, bitrate)?;
    if !bus.listening() {
        return Err("LISTEN_UNCONFIRMED");
    }
    Ok(bus)
}
