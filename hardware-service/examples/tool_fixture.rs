//! 仅在隔离测试目录内校验编号镜像，模拟烧录器的阶段输出。
//! Created on 2026-12-15
//! @author: https://github.com/Linmoqian
fn main() {
    let args = std::env::args().collect::<Vec<_>>().join(" ");
    if args.contains("read-mac") {
        println!("MAC: 11:22:33:44:55:66");
    } else if args.contains("write-flash") || args.contains("verify-flash") {
        for i in 0..3 {
            assert!(std::path::Path::new(&format!("image-{i}.bin")).is_file());
        }
    } else {
        assert!(args.contains("adapter serial 12345678"));
        println!("YF_IDENTIFIED");
        if args.contains("YF_WRITTEN") {
            assert!(std::fs::read("image-0.bin").is_ok_and(|b| b.starts_with(b"FW ")));
            println!("YF_WRITTEN\nYF_VERIFIED\nYF_RESET");
        }
    }
}
