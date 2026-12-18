// 只在用户明确请求时更改自己的登录启动项，隔离配置不读写宿主登录设置。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
use serde_json::{json, Value};
use std::io::{Error, ErrorKind, Result};

fn isolated() -> bool {
    [
        "YUNFENG_RUNTIME_HOME",
        "YUNFENG_DATA_DIR",
        "YUNFENG_SERVER_ENTRY",
        "YUNFENG_SERVICES_DIR",
        "YUNFENG_AGENT_DIR",
        "YUNFENG_SERVER_PORT",
    ]
    .iter()
    .any(|key| std::env::var_os(key).is_some_and(|s| !s.is_empty()))
}

pub(crate) fn configure(action: &str) -> std::result::Result<Value, &'static str> {
    let change = match action {
        "status" => None,
        "enable" => Some(true),
        "disable" => Some(false),
        _ => return Err("invalid_action"),
    };
    if isolated() {
        if change.is_some() {
            return Err("isolated_profile");
        }
        return Ok(json!({"enabled":false,"scope":"isolated"}));
    }
    let exe = std::env::current_exe().map_err(|_| "autostart_unavailable")?;
    let path = exe.to_str().ok_or("autostart_unavailable")?;
    let enabled = setting(path, change).map_err(|error| match error.kind() {
        ErrorKind::AlreadyExists => "autostart_conflict",
        _ => "autostart_unavailable",
    })?;
    Ok(json!({"enabled":enabled,"scope":"user"}))
}

#[cfg(windows)]
fn setting(executable: &str, change: Option<bool>) -> Result<bool> {
    use winreg::enums::{HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE};
    use winreg::RegKey;
    const KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    const NAME: &str = "YunfengUserService";
    let profile = RegKey::predef(HKEY_CURRENT_USER);
    let command = format!("\"{executable}\" --user-service start");
    let run = match profile.open_subkey_with_flags(KEY, KEY_QUERY_VALUE) {
        Ok(key) => key,
        Err(error) if error.kind() == ErrorKind::NotFound => {
            if change != Some(true) {
                return Ok(false);
            }
            profile.create_subkey(KEY)?.0
        }
        Err(error) => return Err(error),
    };
    let enabled = match run.get_value::<String, _>(NAME) {
        Ok(old) if old == command => true,
        Ok(_) => return Err(Error::from(ErrorKind::AlreadyExists)),
        Err(error) if error.kind() == ErrorKind::NotFound => false,
        Err(error) => return Err(error),
    };
    if let Some(update) = change.filter(|value| *value != enabled) {
        let key = profile.open_subkey_with_flags(KEY, KEY_SET_VALUE)?;
        if update {
            key.set_value(NAME, &command)?;
        } else {
            key.delete_value(NAME)?;
        }
        return setting(executable, None);
    }
    Ok(enabled)
}

#[cfg(target_os = "macos")]
fn entry(executable: &str) -> Result<(std::path::PathBuf, String)> {
    let home = std::env::home_dir().ok_or(ErrorKind::NotFound)?;
    let file = home.join("Library/LaunchAgents/com.yunfeng.desktop.service.plist");
    let path = executable
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    let content = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>com.yunfeng.desktop.service</string>
<key>ProgramArguments</key><array><string>{path}</string><string>--user-service</string><string>start</string></array>
<key>RunAtLoad</key><true/><key>AbandonProcessGroup</key><true/>
</dict></plist>
"#
    );
    Ok((file, content))
}

#[cfg(all(unix, not(target_os = "macos")))]
fn entry(executable: &str) -> Result<(std::path::PathBuf, String)> {
    if executable.contains(['"', '\\', '$', '\n', '\r', '\u{60}']) {
        return Err(Error::from(ErrorKind::InvalidInput));
    }
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .map(std::path::PathBuf::from)
        .filter(|base| base.is_absolute())
        .or_else(|| std::env::home_dir().map(|home| home.join(".config")))
        .ok_or(ErrorKind::NotFound)?;
    let file = base.join("autostart/yunfeng-user-service.desktop");
    let bin = executable.replace('%', "%%");
    let content = format!("[Desktop Entry]\nType=Application\nName=Yunfeng\nExec=\"{bin}\" --user-service start\nTerminal=false\n");
    Ok((file, content))
}

#[cfg(unix)]
fn setting(executable: &str, change: Option<bool>) -> Result<bool> {
    use std::io::Write;
    let (path, content) = entry(executable)?;
    let enabled = match path.symlink_metadata() {
        Ok(info) if info.is_file() && std::fs::read_to_string(&path)? == content => true,
        Ok(_) => return Err(Error::from(ErrorKind::AlreadyExists)),
        Err(error) if error.kind() == ErrorKind::NotFound => false,
        Err(error) => return Err(error),
    };
    match (enabled, change) {
        (true, Some(false)) => std::fs::remove_file(&path)?,
        (false, Some(true)) => {
            let folder = path.parent().ok_or(ErrorKind::NotFound)?;
            std::fs::create_dir_all(folder)?;
            let mut staging = tempfile::NamedTempFile::new_in(folder)?;
            staging.write_all(content.as_bytes())?;
            staging.as_file().sync_all()?;
            staging.persist_noclobber(&path)?;
        }
        _ => return Ok(enabled),
    }
    setting(executable, None)
}
