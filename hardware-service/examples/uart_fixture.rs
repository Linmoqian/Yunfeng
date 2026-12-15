//! 跨栈测试的 USB 边界替身，无真实硬件接口。
//! Created on 2026-12-15
//! @author: https://github.com/Linmoqian
use std::io::{self, BufReader, Cursor, Read};
use yunfeng_hardware::{
    can::{Adapter, Bus, Driver as CanDriver, Frame},
    serve_with_can,
    uart::{Driver, Port},
};

#[derive(Default)]
struct Fixture(u32);
impl Driver for Fixture {
    fn send_once(&mut self, _: &str, baud: u32, data: &[u8]) -> Result<(), &'static str> {
        if baud == 115200 && data == b"AB" {
            Ok(())
        } else {
            Err("INVALID_FIXTURE")
        }
    }
    fn ports(&mut self) -> io::Result<Vec<Port>> {
        Ok(vec![Port {
            name: "COM9".to_owned(),
            identity: "UART-FIXTURE".to_owned(),
            location: "TEST-ONLY".to_owned(),
        }])
    }
    fn open(&mut self, _: &Port, baud: u32) -> io::Result<Box<dyn Read>> {
        // 只在独立测试进程中模拟下发后、返回结果前退出。
        if baud == 123456 {
            std::process::exit(17);
        }
        if baud == 460800 {
            self.0 += 1;
            return Ok(Box::new(Cursor::new(
                format!("FW fw-0{}\n", self.0).into_bytes(),
            )));
        }
        if baud == 230400 {
            return Ok(Box::new(Cursor::new("FW fw-01\r\n".as_bytes())));
        }
        if baud != 115200 {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        Ok(Box::new(Cursor::new("模拟启动\nFAULT 07\n".as_bytes())))
    }
}

struct TestCan(u8);
impl CanDriver for TestCan {
    fn adapters(&mut self) -> Result<Vec<Adapter>, &'static str> {
        Ok(vec![Adapter {
            handle: 81,
            device_id: 42,
            available: true,
        }])
    }
    fn open(&mut self, _: &Adapter, _: u32) -> Result<Box<dyn Bus>, &'static str> {
        Ok(Box::new(Self(0)))
    }
}
impl Bus for TestCan {
    fn send_once(&mut self, id: u32, extended: bool, data: &[u8]) -> Result<(), &'static str> {
        if id == 291 && !extended && data == [1, 2] {
            Ok(())
        } else {
            Err("INVALID_FIXTURE")
        }
    }
    fn listening(&self) -> bool {
        true
    }
    fn read(&mut self) -> Result<Option<Frame>, &'static str> {
        if self.0 >= 2 {
            return Ok(None);
        }
        self.0 += 1;
        let extended = self.0 == 2;
        Ok(Some(Frame {
            can_id: 291,
            extended,
            rtr: false,
            dlc: 2,
            data: if extended {
                [1, 0, 0, 0, 0, 0, 0, 0]
            } else {
                [254, 255, 0, 0, 0, 0, 0, 0]
            },
            device_us: 100 + u64::from(self.0),
        }))
    }
}

fn main() -> io::Result<()> {
    if std::env::args().nth(1).as_deref() == Some("--program") {
        return yunfeng_hardware::programmer::serve_with(&mut Fixture::default());
    }
    serve_with_can(
        BufReader::new(io::stdin()),
        io::stdout().lock(),
        Fixture::default(),
        TestCan(0),
    )
}
