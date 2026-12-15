//! 独立进程锁定设备及只读镜像，本机工具输出不进入协议回执。
//! Created on 2026-12-15
//! @author: https://github.com/Linmoqian
use crate::{
    flash::{self, Tools},
    resources::lock_channel,
    uart::{self, Driver},
};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs::{File, OpenOptions},
    io::{self, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Job {
    profile: Value,
    tool: PathBuf,
    tool_digest: String,
    locks: Vec<String>,
}

struct Local<'a>(PathBuf, &'a mut dyn Driver);
impl Tools for Local<'_> {
    fn port(&mut self, key: &str) -> Result<String, &'static str> {
        let ports = self.1.ports().map_err(|_| "DEVICE_ABSENT")?;
        Ok(uart::resolve(&ports, key)?.name.clone())
    }
    fn invoke(&mut self, args: &[String]) -> Result<(bool, String), &'static str> {
        let mut output = OpenOptions::new()
            .create(true)
            .truncate(true)
            .read(true)
            .write(true)
            .open("tool-output.tmp")
            .map_err(|_| "TOOL_OUTPUT")?;
        let mut command = Command::new(&self.0);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let mut child = command
            .args(args)
            .stdin(Stdio::null())
            .stdout(output.try_clone().map_err(|_| "TOOL_OUTPUT")?)
            .stderr(output.try_clone().map_err(|_| "TOOL_OUTPUT")?)
            .spawn()
            .map_err(|_| "TOOL_START")?;
        let start = std::time::Instant::now();
        let status = loop {
            if let Some(status) = child.try_wait().map_err(|_| "TOOL_WAIT")? {
                break status;
            }
            if start.elapsed().as_secs() >= 180
                || output.metadata().is_ok_and(|m| m.len() > 4194304)
            {
                let _ = child.kill();
                let _ = child.wait();
                return Err("TOOL_TIMEOUT");
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        };
        output.seek(SeekFrom::Start(0)).map_err(|_| "TOOL_OUTPUT")?;
        let mut bytes = Vec::new();
        output
            .take(4194304)
            .read_to_end(&mut bytes)
            .map_err(|_| "TOOL_OUTPUT")?;
        Ok((
            status.success(),
            String::from_utf8_lossy(&bytes).into_owned(),
        ))
    }
}

fn pin(path: &Path) -> io::Result<File> {
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.share_mode(1);
    }
    options.open(path)
}

fn run(job: Job, driver: &mut dyn Driver) -> Result<Value, &'static str> {
    if !job.tool.is_absolute()
        || !(1..=4).contains(&job.locks.len())
        || !job
            .locks
            .iter()
            .all(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
    {
        return Err("INVALID_PROFILE");
    }
    let mut exe = pin(&job.tool).map_err(|_| "COMPONENT_CHANGED")?;
    let mut hash = Sha256::new();
    io::copy(&mut exe, &mut hash).map_err(|_| "COMPONENT_CHANGED")?;
    if format!("{:x}", hash.finalize()) != job.tool_digest {
        return Err("COMPONENT_CHANGED");
    }
    let mut locks = Vec::new();
    for key in &job.locks {
        locks.push(lock_channel(key).map_err(|_| "RESOURCE_BUSY")?);
    }
    let images = job.profile["files"].as_array().ok_or("INVALID_PROFILE")?;
    if !(1..=8).contains(&images.len()) {
        return Err("INVALID_PROFILE");
    }
    let mut bytes = Vec::new();
    let mut total = 0;
    for n in 0..images.len() {
        let path = PathBuf::from(format!("image-{n}.bin"));
        if !path.symlink_metadata().is_ok_and(|m| m.is_file()) {
            return Err("MISSING_IMAGE");
        }
        let mut data = Vec::new();
        let mut image = pin(&path).map_err(|_| "MISSING_IMAGE")?;
        (&mut image)
            .take(16777217 - total)
            .read_to_end(&mut data)
            .map_err(|_| "MISSING_IMAGE")?;
        total += data.len() as u64;
        if total > 16777216 {
            return Err("IMAGE_RANGE");
        }
        locks.push(image);
        bytes.push(data);
    }
    let result = flash::execute(job.profile, &bytes, &mut Local(job.tool, driver));
    let _ = std::fs::remove_file("tool-output.tmp");
    Ok(result)
}

/// 仅从私有标准输入读取一个固定作业。调用方须提供独立、可信的工作目录。
pub fn serve() -> io::Result<()> {
    serve_with(&mut uart::Platform)
}

/// 由进程入口提供与常规采集相同的串口枚举实现。
pub fn serve_with(driver: &mut dyn Driver) -> io::Result<()> {
    let mut body = Vec::new();
    io::stdin().take(65537).read_to_end(&mut body)?;
    let result = if body.len() > 65536 {
        Err("FRAME_TOO_LARGE")
    } else {
        serde_json::from_slice(&body)
            .map_err(|_| "INVALID_REQUEST")
            .and_then(|job| run(job, driver))
    };
    println!(
        "{}",
        result.unwrap_or_else(|reason| json!({"state":"failed","stage":"prepare","reason":reason}))
    );
    Ok(())
}
