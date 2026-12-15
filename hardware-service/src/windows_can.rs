//! 按 PCAN-Basic 的 Windows C ABI 从系统目录动态加载驱动，通道对象负责关闭。
//! Created on 2026-12-15
//! @author: https://github.com/Linmoqian
use crate::can::{Adapter, Bus, Driver, Frame, Platform};
use std::ffi::c_void;
use windows_sys::Win32::{
    Foundation::{FreeLibrary, HMODULE},
    System::LibraryLoader::{GetProcAddress, LoadLibraryExW, LOAD_LIBRARY_SEARCH_SYSTEM32},
};

#[derive(Clone, Copy)]
#[repr(C)]
struct Info {
    handle: u16,
    kind: u8,
    controller: u8,
    features: u32,
    name: [u8; 33],
    device_id: u32,
    condition: u32,
}
#[derive(Default)]
#[repr(C)]
struct Message {
    id: u32,
    flags: u8,
    len: u8,
    data: [u8; 8],
}
#[derive(Default)]
#[repr(C)]
struct Stamp {
    millis: u32,
    overflow: u16,
    micros: u16,
}
const _: () =
    assert!(size_of::<Info>() == 52 && size_of::<Message>() == 16 && size_of::<Stamp>() == 8);

type ValueFn = unsafe extern "system" fn(u16, u8, *mut c_void, u32) -> u32;
type Init = unsafe extern "system" fn(u16, u16, u8, u32, u16) -> u32;
type Close = unsafe extern "system" fn(u16) -> u32;
type WriteFn = unsafe extern "system" fn(u16, *mut Message) -> u32;
type ReadFn = unsafe extern "system" fn(u16, *mut Message, *mut Stamp) -> u32;
struct Module(HMODULE);
impl Drop for Module {
    fn drop(&mut self) {
        unsafe {
            FreeLibrary(self.0);
        }
    }
}
struct Api {
    get: ValueFn,
    set: ValueFn,
    init: Init,
    close: Close,
    read: ReadFn,
    write: WriteFn,
    _module: Module,
}
impl Api {
    fn load() -> Result<Self, &'static str> {
        let name: Vec<_> = "PCANBasic.dll\0".encode_utf16().collect();
        let handle = unsafe {
            LoadLibraryExW(
                name.as_ptr(),
                std::ptr::null_mut(),
                LOAD_LIBRARY_SEARCH_SYSTEM32,
            )
        };
        if handle.is_null() {
            return Err("PCAN_UNAVAILABLE");
        }
        let module = Module(handle);
        // 函数指针只在模块存活期间使用，签名与 PCANBasic.h 对应。
        macro_rules! symbol {
            ($name:literal,$ty:ty) => {{
                let address = unsafe { GetProcAddress(handle, concat!($name, "\0").as_ptr()) }
                    .ok_or("PCAN_INCOMPATIBLE")?;
                unsafe { std::mem::transmute::<unsafe extern "system" fn() -> isize, $ty>(address) }
            }};
        }
        Ok(Self {
            get: symbol!("CAN_GetValue", ValueFn),
            set: symbol!("CAN_SetValue", ValueFn),
            init: symbol!("CAN_Initialize", Init),
            close: symbol!("CAN_Uninitialize", Close),
            write: symbol!("CAN_Write", WriteFn),
            read: symbol!("CAN_Read", ReadFn),
            _module: module,
        })
    }
    fn value(&self, channel: u16, param: u8) -> Result<u32, &'static str> {
        let mut word = 0u32;
        if unsafe { (self.get)(channel, param, (&mut word as *mut u32).cast(), 4) } != 0 {
            return Err("PCAN_QUERY_FAILED");
        }
        Ok(word)
    }
}

struct Channel {
    api: Api,
    handle: u16,
}
impl Drop for Channel {
    fn drop(&mut self) {
        unsafe {
            (self.api.close)(self.handle);
        }
    }
}

impl Driver for Platform {
    fn adapters(&mut self) -> Result<Vec<Adapter>, &'static str> {
        let api = Api::load()?;
        let n = api.value(0, 0x2a)?;
        if n == 0 {
            return Ok(Vec::new());
        }
        if n > 256 {
            return Err("PCAN_INCOMPATIBLE");
        }
        let mut rows = vec![
            Info {
                handle: 0,
                kind: 0,
                controller: 0,
                features: 0,
                name: [0; 33],
                device_id: 0,
                condition: 0
            };
            n as usize
        ];
        if unsafe {
            (api.get)(
                0,
                0x2b,
                rows.as_mut_ptr().cast(),
                n * size_of::<Info>() as u32,
            )
        } != 0
        {
            return Err("PCAN_QUERY_FAILED");
        }
        Ok(rows
            .into_iter()
            .filter(|row| {
                row.kind == 5 && row.controller == 0 && row.name.starts_with(b"PCAN-USB\0")
            })
            .map(|r| Adapter {
                handle: r.handle,
                device_id: r.device_id,
                available: r.condition == 1,
            })
            .collect())
    }
    fn open(&mut self, adapter: &Adapter, bitrate: u32) -> Result<Box<dyn Bus>, &'static str> {
        let btr = match bitrate {
            125000 => 0x031c,
            250000 => 0x011c,
            500000 => 0x001c,
            1000000 => 0x0014,
            _ => return Err("INVALID_BITRATE"),
        };
        let api = Api::load()?;
        let handle = adapter.handle;
        let mut passive = 1u32;
        if unsafe { (api.set)(handle, 8, (&mut passive as *mut u32).cast(), 4) } != 0
            || api.value(handle, 8) != Ok(1)
        {
            return Err("LISTEN_UNCONFIRMED");
        }
        if unsafe { (api.init)(handle, btr, 0, 0, 0) } != 0 {
            return Err("PCAN_INIT_FAILED");
        }
        let bus = Channel { api, handle };
        if bus.api.value(handle, 1)? != adapter.device_id {
            return Err("DEVICE_MISMATCH");
        }
        Ok(Box::new(bus))
    }
}
impl Channel {
    fn set_listening(&self, mut mode: u32) -> bool {
        unsafe {
            (self.api.set)(self.handle, 8, (&mut mode as *mut u32).cast(), 4) == 0
                && self.api.value(self.handle, 8) == Ok(mode)
        }
    }
}
impl Bus for Channel {
    fn send_once(&mut self, id: u32, extended: bool, data: &[u8]) -> Result<(), &'static str> {
        if data.is_empty() || data.len() > 8 || id > if extended { 0x1fffffff } else { 0x7ff } {
            return Err("INVALID_FRAME");
        }
        let mut msg = Message {
            id,
            flags: if extended { 2 } else { 0 },
            len: data.len() as u8,
            ..Default::default()
        };
        msg.data[..data.len()].copy_from_slice(data);
        let status = if self.set_listening(0) {
            if unsafe { (self.api.write)(self.handle, &mut msg) } == 0 {
                Ok(())
            } else {
                Err("CAN_WRITE_REJECTED")
            }
        } else {
            Err("MODE_UNCONFIRMED")
        };
        if !self.set_listening(1) {
            return Err("RESTORE_UNKNOWN");
        }
        status
    }
    fn listening(&self) -> bool {
        self.api.value(self.handle, 8) == Ok(1)
    }
    fn read(&mut self) -> Result<Option<Frame>, &'static str> {
        let (mut msg, mut stamp) = (Message::default(), Stamp::default());
        match unsafe { (self.api.read)(self.handle, &mut msg, &mut stamp) } {
            0 => (),
            0x20 => return Ok(None),
            code if code & 0x10 != 0 => return Err("CAN_BUS_OFF"),
            code if code & 0x42 != 0 => return Err("CAN_OVERRUN"),
            _ => return Err("CAN_READ_FAILED"),
        }
        if msg.flags & !3 != 0 || msg.len > 8 || stamp.micros > 999 {
            return Err("CAN_STATUS_FRAME");
        }
        Ok(Some(Frame {
            can_id: msg.id,
            extended: msg.flags & 2 != 0,
            rtr: msg.flags & 1 != 0,
            dlc: msg.len,
            data: msg.data,
            device_us: ((u64::from(stamp.overflow) << 32) + u64::from(stamp.millis)) * 1000
                + u64::from(stamp.micros),
        }))
    }
}
