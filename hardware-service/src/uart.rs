//! 串口外设边界，端口名只来源于设备端驱动。
//! Created on 2026-12-15
//! @author: https://github.com/Linmoqian
use std::io::{self, Read};

/// 本机枚举的一次观测，名称只在当前枚举中有效。
pub struct Port {
    pub name: String,
    pub identity: String,
    pub location: String,
}

/// 驱动只提供枚举和有界超时的被动读接口，不能从请求注入实现。
pub trait Driver {
    /// 只允许一次系统调用，短写或超时由上层作为未知结果保留。
    fn send_once(&mut self, _key: &str, _baud: u32, _data: &[u8]) -> Result<(), &'static str> {
        Err("UART_UNAVAILABLE")
    }
    fn ports(&mut self) -> io::Result<Vec<Port>>;
    fn open(&mut self, port: &Port, baud: u32) -> io::Result<Box<dyn Read>>;
}

pub struct Platform;

#[cfg(not(windows))]
impl Driver for Platform {
    fn ports(&mut self) -> io::Result<Vec<Port>> {
        Err(io::ErrorKind::Unsupported.into())
    }
    fn open(&mut self, _: &Port, _: u32) -> io::Result<Box<dyn Read>> {
        Err(io::ErrorKind::Unsupported.into())
    }
}

fn digest(port: &Port) -> Option<String> {
    use sha2::{Digest, Sha256};
    if port.identity.is_empty() || port.location.is_empty() {
        return None;
    }
    let bytes = serde_json::to_vec(&[&port.identity, &port.location]).ok()?;
    Some(format!("{:x}", Sha256::digest(bytes)))
}

pub(crate) fn list(driver: &mut dyn Driver, id: &str) -> serde_json::Value {
    use serde_json::json;
    let Ok(ports) = driver.ports() else {
        return json!({"id":id,"error":"UART_UNAVAILABLE"});
    };
    if ports.len() > 128 {
        return json!({"id":id,"error":"TOO_MANY_PORTS"});
    }
    let rows: Vec<_> = ports
        .iter()
        .map(|port| json!({"port":port.name,"fingerprint":digest(port)}))
        .collect();
    json!({"id":id,"result":{"ports":rows}})
}

pub(crate) fn connect(
    driver: &mut dyn Driver,
    key: &str,
    baud: u32,
) -> Result<Box<dyn Read>, &'static str> {
    let ports = driver.ports().map_err(|_| "UART_UNAVAILABLE")?;
    let port = resolve(&ports, key)?;
    let handle = driver
        .open(port, baud)
        .map_err(|error| match error.kind() {
            io::ErrorKind::PermissionDenied | io::ErrorKind::WouldBlock => "RESOURCE_BUSY",
            io::ErrorKind::NotFound => "DEVICE_ABSENT",
            _ => "UART_UNAVAILABLE",
        })?;
    let after = driver.ports().map_err(|_| "UART_UNAVAILABLE")?;
    if resolve(&after, key)?.name != port.name {
        return Err("DEVICE_MISMATCH");
    }
    Ok(handle)
}

pub(crate) fn resolve<'a>(ports: &'a [Port], key: &str) -> Result<&'a Port, &'static str> {
    if ports.is_empty() {
        return Err("DEVICE_ABSENT");
    }
    let mut candidates = ports.iter().filter(|p| digest(p).as_deref() == Some(key));
    let port = candidates.next().ok_or("DEVICE_MISMATCH")?;
    if candidates.next().is_some()
        || ports
            .iter()
            .filter(|p| p.name.eq_ignore_ascii_case(&port.name))
            .count()
            != 1
    {
        return Err("DEVICE_AMBIGUOUS");
    }
    Ok(port)
}
