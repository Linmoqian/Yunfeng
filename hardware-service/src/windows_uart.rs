//! Windows 串口按即插即用标识与位置枚举，握手和枚举均不打开端口。
//! Created on 2026-12-15
//! @author: https://github.com/Linmoqian
use crate::uart::{Driver, Platform, Port};
use std::io::{self, Read, Write};
use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
use std::ptr::{null, null_mut};
use windows_sys::Win32::Devices::{Communication::*, DeviceAndDriverInstallation::*};
use windows_sys::Win32::Foundation::{ERROR_NO_MORE_ITEMS, INVALID_HANDLE_VALUE};
use windows_sys::Win32::System::Registry::*;

struct Devices(HDEVINFO);
impl Drop for Devices {
    fn drop(&mut self) {
        // 只持有一次成功枚举的句柄。
        unsafe {
            SetupDiDestroyDeviceInfoList(self.0);
        }
    }
}

fn first(buf: &[u16]) -> Option<String> {
    let end = buf.iter().position(|ch| *ch == 0)?;
    String::from_utf16(&buf[..end])
        .ok()
        .filter(|s| !s.is_empty() && s.len() <= 256)
}

fn port_name(set: &Devices, entry: &SP_DEVINFO_DATA) -> Option<String> {
    let mut buf = [0u16; 32];
    let mut bytes = size_of_val(&buf) as u32;
    let mut kind = 0;
    // 注册表只访问系统提供的设备项，限制 PortName 的类型和长度。
    unsafe {
        let key = SetupDiOpenDevRegKey(
            set.0,
            entry,
            DICS_FLAG_GLOBAL,
            0,
            DIREG_DEV,
            KEY_QUERY_VALUE,
        );
        if key == INVALID_HANDLE_VALUE || key.is_null() {
            return None;
        }
        let status = RegQueryValueExW(
            key,
            windows_sys::w!("PortName"),
            null(),
            &mut kind,
            buf.as_mut_ptr().cast(),
            &mut bytes,
        );
        RegCloseKey(key);
        if status != 0 || kind != REG_SZ {
            return None;
        }
    }
    let name = first(&buf)?.to_ascii_uppercase();
    let digits = name.strip_prefix("COM")?;
    if digits.is_empty() || !digits.bytes().all(|n| n.is_ascii_digit()) {
        return None;
    }
    Some(name)
}

fn location(dev: u32) -> Option<String> {
    let mut buf = [0u16; 2048];
    let mut bytes = size_of_val(&buf) as u32;
    let mut kind = 0;
    let status = unsafe {
        CM_Get_DevNode_Registry_PropertyW(
            dev,
            CM_DRP_LOCATION_PATHS,
            &mut kind,
            buf.as_mut_ptr().cast(),
            &mut bytes,
            0,
        )
    };
    if status != CR_SUCCESS || kind != REG_MULTI_SZ {
        return None;
    }
    first(&buf)
}

fn instance(dev: u32) -> Option<String> {
    let mut buf = [0u16; 256];
    if unsafe { CM_Get_Device_IDW(dev, buf.as_mut_ptr(), buf.len() as u32, 0) } != CR_SUCCESS {
        return None;
    }
    first(&buf)
}

fn unique(dev: u32) -> bool {
    let mut flags = 0u32;
    let mut bytes = size_of_val(&flags) as u32;
    let mut kind = 0;
    let status = unsafe {
        CM_Get_DevNode_Registry_PropertyW(
            dev,
            CM_DRP_CAPABILITIES,
            &mut kind,
            (&mut flags as *mut u32).cast(),
            &mut bytes,
            0,
        )
    };
    status == CR_SUCCESS && kind == REG_DWORD && flags & CM_DEVCAP_UNIQUEID != 0
}

fn identity(dev: u32) -> Option<String> {
    let id = instance(dev)?;
    if unique(dev) {
        return Some(id);
    }
    // 复合 USB 的接口可能没有独立序列号，只允许回溯同一个 VID/PID 的直接父设备。
    let (hardware, _) = id.rsplit_once('\\')?;
    let (model, _) = hardware.split_once("&MI_")?;
    if !model.starts_with("USB\\VID_") || !model.contains("&PID_") {
        return None;
    }
    let mut parent = 0;
    if unsafe { CM_Get_Parent(&mut parent, dev, 0) } != CR_SUCCESS || !unique(parent) {
        return None;
    }
    let parent_id = instance(parent)?;
    let (parent_model, serial) = parent_id.rsplit_once('\\')?;
    (model == parent_model).then(|| format!("{hardware}\\{serial}"))
}

impl Driver for Platform {
    fn ports(&mut self) -> io::Result<Vec<Port>> {
        let handle = unsafe {
            SetupDiGetClassDevsW(&GUID_DEVCLASS_PORTS, null(), null_mut(), DIGCF_PRESENT)
        };
        if handle == -1 {
            return Err(io::Error::last_os_error());
        }
        let set = Devices(handle);
        let mut ports = Vec::new();
        for index in 0..4096 {
            let mut entry = SP_DEVINFO_DATA {
                cbSize: size_of::<SP_DEVINFO_DATA>() as u32,
                ..Default::default()
            };
            if unsafe { SetupDiEnumDeviceInfo(set.0, index, &mut entry) } == 0 {
                let error = io::Error::last_os_error();
                if error.raw_os_error() == Some(ERROR_NO_MORE_ITEMS as i32) {
                    return Ok(ports);
                }
                return Err(error);
            }
            if let Some(name) = port_name(&set, &entry) {
                ports.push(Port {
                    name,
                    identity: identity(entry.DevInst).unwrap_or_default(),
                    location: location(entry.DevInst).unwrap_or_default(),
                });
            }
        }
        Err(io::ErrorKind::InvalidData.into())
    }

    fn open(&mut self, port: &Port, baud: u32) -> io::Result<Box<dyn Read>> {
        Ok(Box::new(open_port(port, baud)?))
    }
    fn send_once(&mut self, key: &str, baud: u32, data: &[u8]) -> Result<(), &'static str> {
        let before = self.ports().map_err(|_| "UART_UNAVAILABLE")?;
        let port = crate::uart::resolve(&before, key)?;
        let mut file = open_port(port, baud).map_err(|_| "UART_UNAVAILABLE")?;
        let after = self.ports().map_err(|_| "UART_UNAVAILABLE")?;
        if crate::uart::resolve(&after, key)?.name != port.name {
            return Err("DEVICE_MISMATCH");
        }
        match file.write(data) {
            Ok(n) if n == data.len() => Ok(()),
            _ => Err("SEND_UNKNOWN"),
        }
    }
}
fn open_port(port: &Port, baud: u32) -> io::Result<std::fs::File> {
    let digits = port
        .name
        .strip_prefix("COM")
        .ok_or(io::ErrorKind::InvalidInput)?;
    if digits.is_empty() || !digits.bytes().all(|n| n.is_ascii_digit()) {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let file = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .share_mode(0)
        .open(format!(r"\\.\COM{digits}"))?;
    let handle = file.as_raw_handle();
    let mut config = DCB {
        DCBlength: size_of::<DCB>() as u32,
        ..Default::default()
    };
    let timeouts = COMMTIMEOUTS {
        ReadIntervalTimeout: u32::MAX,
        WriteTotalTimeoutConstant: 1000,
        ..Default::default()
    };
    // Win32 串口配置沿用驱动保留字段。只启用二进制模式，不做软件流控、周期写入或手动复位。
    unsafe {
        if GetCommState(handle, &mut config) == 0 {
            return Err(io::Error::last_os_error());
        }
        config.BaudRate = baud;
        config.ByteSize = 8;
        config.Parity = NOPARITY;
        config.StopBits = ONESTOPBIT;
        config._bitfield = 1;
        if SetCommState(handle, &config) == 0 || SetCommTimeouts(handle, &timeouts) == 0 {
            return Err(io::Error::last_os_error());
        }
    }
    Ok(file)
}
