//! 跨栈测试的 USB 边界替身，无真实硬件接口。
//! Created on 2026-12-15
//! @author: https://github.com/Linmoqian
use std::io::{self, BufReader, Cursor, Read};
use yunfeng_hardware::{
    serve,
    uart::{Driver, Port},
};

#[derive(Default)]
struct Fixture(u32);
impl Driver for Fixture {
    fn ports(&mut self) -> io::Result<Vec<Port>> {
        Ok(vec![Port {
            name: "COM9".to_owned(),
            identity: "UART-FIXTURE".to_owned(),
            location: "TEST-ONLY".to_owned(),
        }])
    }
    fn open(&mut self, _: &Port, baud: u32) -> io::Result<Box<dyn Read>> {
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

fn main() -> io::Result<()> {
    if std::env::args().nth(1).as_deref() == Some("--program") {
        return yunfeng_hardware::programmer::serve_with(&mut Fixture::default());
    }
    serve(
        BufReader::new(io::stdin()),
        io::stdout().lock(),
        Fixture::default(),
    )
}
