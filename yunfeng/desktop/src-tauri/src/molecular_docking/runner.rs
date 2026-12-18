//! 本地执行固定 1IEP 教学输入，并在截止时间或应用退出时回收进程。
//! Created on 2026-11-30
//! @author: https://github.com/Linmoqian

use std::{
    env,
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
    process::{Child, Command, ExitStatus, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

const FIXTURES: [(&str, &[u8]); 3] = [
    (
        "1iep_receptor.pdbqt",
        include_bytes!("fixtures/1iep_receptor.pdbqt"),
    ),
    (
        "1iep_ligand.pdbqt",
        include_bytes!("fixtures/1iep_ligand.pdbqt"),
    ),
    (
        "1iep_receptor.box.txt",
        include_bytes!("fixtures/1iep_receptor.box.txt"),
    ),
];
const OUTPUT: &str = "output.pdbqt";
const LOG: &str = "vina.log";
const TIMEOUT: Duration = Duration::from_secs(120);
const OUTPUT_LIMIT: u64 = 256 * 1024;

#[derive(Clone, Copy, Debug)]
pub(super) struct Failure {
    pub(super) code: &'static str,
    pub(super) message: &'static str,
}

const NOT_FOUND: Failure = Failure {
    code: "VINA_NOT_FOUND",
    message: "未找到 AutoDock Vina，请将 vina 加入 PATH 或配置 YUNFENG_VINA_BIN 后重启",
};
const INVALID_CONFIG: Failure = Failure {
    code: "VINA_CONFIG_INVALID",
    message: "YUNFENG_VINA_BIN 需要指向本机可信 Vina 可执行文件的绝对路径",
};
const BUSY: Failure = Failure {
    code: "DOCKING_BUSY",
    message: "已有对接在运行，请等待完成",
};
const CANCELLED: Failure = Failure {
    code: "DOCKING_CANCELLED",
    message: "对接已停止",
};
const TIMED_OUT: Failure = Failure {
    code: "DOCKING_TIMEOUT",
    message: "对接超过 120 秒，已停止运行",
};
pub(super) const IO_ERROR: Failure = Failure {
    code: "DOCKING_IO_ERROR",
    message: "无法准备对接所需的本地临时文件",
};
pub(super) const PROCESS_FAILED: Failure = Failure {
    code: "DOCKING_PROCESS_FAILED",
    message: "Vina 未能完成对接，请核对可执行文件版本后重试",
};
const INVALID_OUTPUT: Failure = Failure {
    code: "DOCKING_OUTPUT_INVALID",
    message: "Vina 未返回可读取的对接姿势",
};

pub(super) struct Output {
    pub(super) engine: String,
    pub(super) pdbqt: String,
}

#[derive(Default)]
pub(super) struct RunControl {
    active: AtomicBool,
    closed: AtomicBool,
    child: Mutex<Option<Child>>,
}

impl RunControl {
    pub(super) fn acquire(self: &Arc<Self>) -> Result<Permit, Failure> {
        if self.closed.load(Ordering::Acquire) {
            return Err(CANCELLED);
        }
        self.active
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map_err(|_| BUSY)?;
        Ok(Permit(self.clone()))
    }

    pub(super) fn close(&self) {
        self.closed.store(true, Ordering::Release);
        self.kill_child();
    }

    fn kill_child(&self) {
        let child = self
            .child
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
            .take();
        if let Some(mut child) = child {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    fn spawn(&self, command: &mut Command) -> Result<(), Failure> {
        let mut slot = self.child.lock().map_err(|_| PROCESS_FAILED)?;
        // 与退出回收共用锁，防止停机信号之后还有新进程启动。
        if self.closed.load(Ordering::Acquire) {
            return Err(CANCELLED);
        }
        *slot = Some(command.spawn().map_err(|_| PROCESS_FAILED)?);
        Ok(())
    }

    fn wait(&self) -> Result<ExitStatus, Failure> {
        let started = Instant::now();
        loop {
            {
                let mut slot = self.child.lock().map_err(|_| PROCESS_FAILED)?;
                let child = slot.as_mut().ok_or(CANCELLED)?;
                if let Some(status) = child.try_wait().map_err(|_| PROCESS_FAILED)? {
                    slot.take();
                    return Ok(status);
                }
            }
            if started.elapsed() >= TIMEOUT {
                self.kill_child();
                return Err(TIMED_OUT);
            }
            thread::sleep(Duration::from_millis(50));
        }
    }
}

pub(super) struct Permit(Arc<RunControl>);

impl Drop for Permit {
    fn drop(&mut self) {
        self.0.kill_child();
        self.0.active.store(false, Ordering::Release);
    }
}

impl Permit {
    pub(super) fn run(&self, directory: &Path) -> Result<Output, Failure> {
        let executable = resolve_executable()?;
        for (name, bytes) in FIXTURES {
            fs::write(directory.join(name), bytes).map_err(|_| IO_ERROR)?;
        }
        let log = File::create(directory.join(LOG)).map_err(|_| IO_ERROR)?;
        let mut command = Command::new(executable);
        command
            .current_dir(directory)
            .stdin(Stdio::null())
            .stdout(log)
            .stderr(Stdio::null())
            .args([
                "--receptor",
                "1iep_receptor.pdbqt",
                "--ligand",
                "1iep_ligand.pdbqt",
                "--config",
                "1iep_receptor.box.txt",
                "--seed",
                "20261130",
                "--cpu",
                "2",
                "--exhaustiveness",
                "8",
                "--num_modes",
                "3",
                "--out",
                OUTPUT,
            ]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }
        self.0.spawn(&mut command)?;
        if !self.0.wait()?.success() {
            return Err(PROCESS_FAILED);
        }
        let pdbqt = read_poses(&directory.join(OUTPUT))?;
        Ok(Output {
            engine: engine_name(&directory.join(LOG)),
            pdbqt,
        })
    }
}

fn resolve_executable() -> Result<PathBuf, Failure> {
    if let Some(configured) = env::var_os("YUNFENG_VINA_BIN").filter(|value| !value.is_empty()) {
        return executable(&PathBuf::from(configured)).ok_or(INVALID_CONFIG);
    }
    let path = env::var_os("PATH").ok_or(NOT_FOUND)?;
    let filename = if cfg!(windows) { "vina.exe" } else { "vina" };
    env::split_paths(&path)
        .find_map(|directory| executable(&directory.join(filename)))
        .ok_or(NOT_FOUND)
}

fn executable(path: &Path) -> Option<PathBuf> {
    if !path.is_absolute() {
        return None;
    }
    let path = path.canonicalize().ok()?;
    let metadata = path.metadata().ok()?;
    if !metadata.is_file() {
        return None;
    }
    #[cfg(windows)]
    if !path.extension()?.eq_ignore_ascii_case("exe") {
        return None;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o111 == 0 {
            return None;
        }
    }
    Some(path)
}

fn read_poses(path: &Path) -> Result<String, Failure> {
    let mut output = String::new();
    let size = File::open(path)
        .map_err(|_| INVALID_OUTPUT)?
        .take(OUTPUT_LIMIT + 1)
        .read_to_string(&mut output)
        .map_err(|_| INVALID_OUTPUT)?;
    if size as u64 > OUTPUT_LIMIT
        || !output
            .lines()
            .any(|line| line.starts_with("REMARK VINA RESULT:"))
    {
        return Err(INVALID_OUTPUT);
    }
    Ok(output)
}

fn engine_name(path: &Path) -> String {
    let mut log = Vec::new();
    if let Ok(file) = File::open(path) {
        let _ = file.take(4096).read_to_end(&mut log);
    }
    String::from_utf8_lossy(&log)
        .lines()
        .map(str::trim)
        .find(|line| line.starts_with("AutoDock Vina ") && line.is_ascii() && line.len() <= 48)
        .unwrap_or("AutoDock Vina")
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::RunControl;
    use std::sync::Arc;

    #[test]
    fn only_one_run_is_admitted_and_close_is_final() {
        let control = Arc::new(RunControl::default());
        let permit = control.acquire().ok();
        assert!(permit.is_some());
        assert_eq!(
            control.acquire().err().map(|error| error.code),
            Some("DOCKING_BUSY")
        );
        drop(permit);
        assert!(control.acquire().is_ok());
        control.close();
        assert_eq!(
            control.acquire().err().map(|error| error.code),
            Some("DOCKING_CANCELLED")
        );
    }
}
