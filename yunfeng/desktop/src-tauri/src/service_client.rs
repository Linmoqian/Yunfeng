// 使用用户私有描述文件和单次请求证明核对回环服务，拒绝地址重定向和伪造响应。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
use ring::hmac;
use serde::Deserialize;
use serde_json::Value;
use std::io::{ErrorKind, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const INVALID: &str = "service_unverified";
const MANAGEMENT: &str = "/api/runtime/service";
type Result<T> = std::result::Result<T, &'static str>;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Session {
    version: u32,
    pid: u32,
    pub(crate) port: u16,
    control_key: String,
    client_key: String,
}

fn descriptor() -> Result<PathBuf> {
    let data = std::env::var_os("YUNFENG_DATA_DIR")
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            crate::runtime_home()
                .or_else(std::env::home_dir)
                .map(|home| home.join(".lin"))
        })
        .ok_or(INVALID)?;
    if !data.is_absolute() {
        return Err(INVALID);
    }
    Ok(data.join("user-service.json"))
}

fn read_session() -> Result<Option<Session>> {
    let path = descriptor()?;
    let info = match std::fs::symlink_metadata(&path) {
        Ok(info) => info,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(INVALID),
    };
    if !info.is_file() || info.len() > 4096 {
        return Err(INVALID);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if info.mode() & 0o077 != 0 || info.nlink() != 1 {
            return Err(INVALID);
        }
    }
    let raw = std::fs::read(path).map_err(|_| INVALID)?;
    let session: Session = serde_json::from_slice(&raw).map_err(|_| INVALID)?;
    if session.version != 1
        || session.pid == 0
        || session.port == 0
        || session.control_key.len() != 64
    {
        return Err(INVALID);
    }
    Ok(Some(session))
}

fn sign(key: &hmac::Key, method: &str, path: &str, body: &str) -> Result<String> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| INVALID)?
        .as_millis();
    let nonce = uuid::Uuid::new_v4().simple();
    let raw = format!("{now}\n{nonce}\n{method}\n{path}");
    let mut context = hmac::Context::with_key(key);
    context.update(raw.as_bytes());
    if !body.is_empty() {
        context.update(b"\n");
        context.update(body.as_bytes());
    }
    let mac = context.sign();
    Ok(format!("{now}.{nonce}.{}", hex::encode(mac.as_ref())))
}

fn verify(reply: &str, key: &hmac::Key, proof: &str, code: u16) -> Result<Value> {
    let (headers, body) = reply.split_once("\r\n\r\n").ok_or(INVALID)?;
    if !headers.starts_with(&format!("HTTP/1.1 {code} ")) {
        return Err(INVALID);
    }
    let signature = headers
        .lines()
        .find_map(|line| line.strip_prefix("X-Yunfeng-Response: "))
        .ok_or(INVALID)?;
    let tag = hex::decode(signature).map_err(|_| INVALID)?;
    let signed = format!("{proof}\n{body}");
    hmac::verify(key, signed.as_bytes(), &tag).map_err(|_| INVALID)?;
    serde_json::from_str(body).map_err(|_| INVALID)
}

impl Session {
    pub(crate) fn declared() -> bool {
        descriptor().is_ok_and(|path| path.exists())
    }

    fn request(&self, method: &str, path: &str, status: u16) -> Result<Option<Value>> {
        let address = SocketAddr::from((Ipv4Addr::LOCALHOST, self.port));
        let timeout = Duration::from_secs(2);
        let mut stream = match TcpStream::connect_timeout(&address, timeout) {
            Ok(stream) => stream,
            Err(err) if err.kind() == ErrorKind::ConnectionRefused => return Ok(None),
            Err(_) => return Err(INVALID),
        };
        stream
            .set_read_timeout(Some(timeout))
            .map_err(|_| INVALID)?;
        stream
            .set_write_timeout(Some(timeout))
            .map_err(|_| INVALID)?;
        let bytes = hex::decode(&self.control_key).map_err(|_| INVALID)?;
        let key = hmac::Key::new(hmac::HMAC_SHA256, &bytes);
        let proof = sign(&key, method, path, "")?;
        let request = format!(
            "{method} {path} HTTP/1.1\r\nHost: {address}\r\nX-Yunfeng-Service: {proof}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        );
        stream.write_all(request.as_bytes()).map_err(|_| INVALID)?;
        let mut reply = String::new();
        stream
            .take(8192)
            .read_to_string(&mut reply)
            .map_err(|_| INVALID)?;
        verify(&reply, &key, &proof, status).map(Some)
    }

    pub(crate) fn current() -> Result<Option<(Self, Value)>> {
        let Some(session) = read_session()? else {
            return Ok(None);
        };
        let Some(report) = session.request("GET", MANAGEMENT, 200)? else {
            return Ok(None);
        };
        if report["running"] != true
            || report["pid"] != session.pid
            || report["port"] != session.port
        {
            return Err(INVALID);
        }
        Ok(Some((session, report)))
    }

    pub(crate) fn proof(method: &str, path: &str, body: &str) -> Result<Option<Value>> {
        let Some((session, _)) = Self::current()? else {
            if descriptor()?.exists() {
                return Err(INVALID);
            }
            return Ok(None);
        };
        let secret: [u8; 32] = hex::decode(session.client_key)
            .map_err(|_| INVALID)?
            .try_into()
            .map_err(|_| INVALID)?;
        let key = hmac::Key::new(hmac::HMAC_SHA256, &secret);
        let proof = sign(&key, method, path, body)?;
        Ok(Some(serde_json::json!({"port":session.port,"proof":proof})))
    }

    pub(crate) fn stop(&self) -> Result<()> {
        let reply = self
            .request("POST", "/api/runtime/service/stop", 202)?
            .ok_or(INVALID)?;
        if reply["stopping"] != true {
            return Err(INVALID);
        }
        Ok(())
    }
}
