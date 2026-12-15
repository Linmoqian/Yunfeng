//! 通过私有标准流处理本机 Server 请求。
//! Created on 2026-12-15
//! @author: https://github.com/Linmoqian
use std::io::{self, BufReader};

fn main() -> io::Result<()> {
    if std::env::args().nth(1).as_deref() == Some("--program") {
        return yunfeng_hardware::programmer::serve();
    }
    yunfeng_hardware::serve(
        BufReader::new(io::stdin()),
        io::stdout().lock(),
        yunfeng_hardware::uart::Platform,
    )
}
