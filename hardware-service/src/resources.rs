//! 本机通道按物理标识互斥，多个资源别名共用一个占用者。
//! Created on 2026-12-15
//! @author: https://github.com/Linmoqian
use crate::capture::Capture;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, File, TryLockError};
use std::time::{Duration, Instant};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Binding {
    resource: String,
    physical: String,
}

struct Lease {
    uart: Option<Capture>,
    can: Option<crate::can_capture::Capture>,
    attempted: bool,
    _lock: File,
    owner: String,
    expires: Instant,
}

pub(crate) fn lock_channel(key: &str) -> Result<File, TryLockError> {
    let dir = std::env::temp_dir().join("yunfeng-hardware-locks");
    fs::create_dir_all(&dir).map_err(TryLockError::Error)?;
    let name = format!("{:x}.lock", Sha256::digest(key.as_bytes()));
    // 不删除锁文件，防止两个进程在同一路径锁住不同文件。
    let file = File::options()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(dir.join(name))
        .map_err(TryLockError::Error)?;
    file.try_lock()?;
    Ok(file)
}

pub(crate) struct Resources {
    epoch: Instant,
    driver: Box<dyn crate::uart::Driver>,
    can: Box<dyn crate::can::Driver>,
    aliases: HashMap<String, String>,
    leases: HashMap<String, Lease>,
}

impl Resources {
    pub(crate) fn new(
        driver: impl crate::uart::Driver + 'static,
        can: impl crate::can::Driver + 'static,
    ) -> Self {
        Self {
            epoch: Instant::now(),
            driver: Box::new(driver),
            can: Box::new(can),
            aliases: HashMap::new(),
            leases: HashMap::new(),
        }
    }
    pub(crate) fn poll(&mut self) -> Option<Duration> {
        let mut wait = self.expire()?;
        for lease in self.leases.values_mut() {
            if lease.can.as_mut().is_some_and(|can| can.poll(self.epoch)) {
                wait = wait.min(Duration::from_millis(2));
            }
            if let Some(uart) = lease.uart.as_mut().filter(|c| !c.disconnected()) {
                uart.poll(self.epoch);
                wait = wait.min(Duration::from_millis(2));
            }
        }
        Some(wait)
    }

    pub(crate) fn expire(&mut self) -> Option<Duration> {
        let now = Instant::now();
        self.leases.retain(|_, lease| now < lease.expires);
        self.leases.values().map(|lease| lease.expires - now).min()
    }

    fn bind(&mut self, value: &Value) -> Result<usize, ()> {
        let bindings: Vec<Binding> = serde_json::from_value(value.clone()).map_err(|_| ())?;
        if !(1..=128).contains(&bindings.len()) {
            return Err(());
        }
        let mut aliases = HashMap::new();
        for binding in bindings {
            if !crate::valid_id(&binding.resource)
                || !crate::valid_id(&binding.physical)
                || aliases.insert(binding.resource, binding.physical).is_some()
            {
                return Err(());
            }
        }
        // 后续快照可增加别名，不能移除或重定向已登记的通道。
        if self
            .aliases
            .iter()
            .any(|(name, key)| aliases.get(name) != Some(key))
        {
            return Err(());
        }
        self.aliases = aliases;
        Ok(self.aliases.len())
    }

    pub(crate) fn handle(&mut self, id: &str, input: &Value) -> Value {
        if input["action"] == "can.list" {
            return crate::can::list(self.can.as_mut(), id);
        }
        if input["action"] == "uart.list" {
            return crate::uart::list(self.driver.as_mut(), id);
        }
        if input["action"] == "bind" {
            return match self.bind(&input["bindings"]) {
                Ok(count) => json!({"id":id,"result":{"bound":count}}),
                Err(()) => json!({"id":id,"error":"INVALID_BINDINGS"}),
            };
        }
        if !matches!(
            input["action"].as_str(),
            Some(
                "uart.send"
                    | "can.send"
                    | "reserve"
                    | "release"
                    | "inspect"
                    | "can.open"
                    | "can.read"
                    | "uart.open"
                    | "uart.read"
            )
        ) {
            return json!({"id":id,"error":"UNSUPPORTED"});
        }
        let Some(key) = input["resource"]
            .as_str()
            .and_then(|name| self.aliases.get(name))
        else {
            return json!({"id":id,"error":"RESOURCE_UNKNOWN"});
        };
        let now = Instant::now();
        if matches!(input["action"].as_str(), Some("uart.send" | "can.send")) {
            let Some(lease) = self.leases.get_mut(key).filter(|l| l.owner == id) else {
                return json!({"id":id,"error":"NOT_OWNER"});
            };
            if lease.attempted {
                return json!({"id":id,"error":"ALREADY_ATTEMPTED"});
            }
            if lease.uart.is_some() || lease.can.is_some() {
                return json!({"id":id,"error":"RESOURCE_BUSY"});
            }
            lease.attempted = true;
            return match crate::transmit::send(
                input,
                key,
                self.driver.as_mut(),
                self.can.as_mut(),
                lease.expires,
            ) {
                Ok(result) => json!({"id":id,"result":result}),
                Err(code) => json!({"id":id,"error":code}),
            };
        }
        if input["action"] == "can.read" {
            let Some(lease) = self.leases.get(key).filter(|l| l.owner == id) else {
                return json!({"id":id,"error":"NOT_OWNER"});
            };
            let Some(capture) = &lease.can else {
                return json!({"id":id,"error":"NOT_CONNECTED"});
            };
            let Some(after) = input["after"].as_u64() else {
                return json!({"id":id,"error":"INVALID_REQUEST"});
            };
            return capture.snapshot(id, after);
        }
        if input["action"] == "uart.read" {
            let Some(lease) = self.leases.get(key).filter(|l| l.owner == id) else {
                return json!({"id":id,"error":"NOT_OWNER"});
            };
            let Some(capture) = &lease.uart else {
                return json!({"id":id,"error":"NOT_CONNECTED"});
            };
            let Some(after) = input["after"].as_u64() else {
                return json!({"id":id,"error":"INVALID_REQUEST"});
            };
            return capture.snapshot(id, after);
        }
        if input["action"] == "can.open" {
            let Some(lease) = self.leases.get_mut(key).filter(|l| l.owner == id) else {
                return json!({"id":id,"error":"NOT_OWNER"});
            };
            if lease.can.is_some() || lease.uart.is_some() {
                return json!({"id":id,"error":"RESOURCE_BUSY"});
            }
            let Some(bitrate) = input["bitrate"]
                .as_u64()
                .and_then(|n| u32::try_from(n).ok())
                .filter(|_| {
                    input
                        .as_object()
                        .is_some_and(|m| m.len() == 4 + usize::from(m.contains_key("dbc")))
                })
            else {
                return json!({"id":id,"error":"INVALID_REQUEST"});
            };
            let dbc = if let Some(d) = input.get("dbc") {
                match crate::dbc::Database::parse(
                    d["source"].as_str().unwrap_or_default(),
                    d["text"].as_str().unwrap_or_default(),
                ) {
                    Ok(db) => Some(db),
                    Err(code) => return json!({"id":id,"error":code}),
                }
            } else {
                None
            };
            return match crate::can::connect(self.can.as_mut(), key, bitrate) {
                Ok(bus) if Instant::now() < lease.expires => {
                    lease.can = Some(crate::can_capture::Capture::new(bus, dbc));
                    json!({"id":id,"result":{"state":"listening","bitrate":bitrate}})
                }
                Ok(_) => json!({"id":id,"error":"LEASE_EXPIRED"}),
                Err(code) => json!({"id":id,"error":code}),
            };
        }
        if input["action"] == "uart.open" {
            if input.as_object().is_none_or(|o| o.len() != 4)
                || !input["baud"]
                    .as_u64()
                    .is_some_and(|rate| (300..=4_000_000).contains(&rate))
            {
                return json!({"id":id,"error":"INVALID_REQUEST"});
            }
            let Some(lease) = self.leases.get_mut(key).filter(|lease| lease.owner == id) else {
                return json!({"id":id,"error":"NOT_OWNER"});
            };
            if lease.uart.as_ref().is_some_and(Capture::disconnected) {
                return json!({"id":id,"error":"UART_DISCONNECTED"});
            }
            if lease.uart.is_some() || lease.can.is_some() {
                return json!({"id":id,"error":"RESOURCE_BUSY"});
            }
            let baud = input["baud"].as_u64().unwrap_or_default() as u32;
            return match crate::uart::connect(self.driver.as_mut(), key, baud) {
                Ok(stream) if Instant::now() < lease.expires => {
                    lease.uart = Some(Capture::new(stream));
                    json!({"id":id,"result":{"state":"connected","baud":baud}})
                }
                Ok(_) => json!({"id":id,"error":"LEASE_EXPIRED"}),
                Err(code) => json!({"id":id,"error":code}),
            };
        }
        if input["action"] == "inspect" {
            let held = self.leases.get(key).is_some_and(|lease| lease.owner == id);
            return json!({"id":id,"result":{"state":if held {"reserved"} else {"not_held"}}});
        }
        if input["action"] == "release" {
            if self.leases.get(key).is_none_or(|lease| lease.owner != id) {
                return json!({"id":id,"error":"NOT_OWNER"});
            }
            self.leases.remove(key);
            return json!({"id":id,"result":{"state":"released"}});
        }
        let Some(ttl) = input["ttlMs"]
            .as_u64()
            .filter(|ttl| (1..=300_000).contains(ttl))
        else {
            return json!({"id":id,"error":"INVALID_REQUEST"});
        };
        if let Some(lease) = self.leases.get(key) {
            return json!({"id":id,"error":"RESOURCE_BUSY","owner":lease.owner,"next":"wait_for_release"});
        }
        let lock = match lock_channel(key) {
            Ok(file) => file,
            Err(TryLockError::WouldBlock) => {
                return json!({"id":id,"error":"RESOURCE_BUSY",
                "owner":null,"next":"wait_for_release"})
            }
            Err(TryLockError::Error(_)) => return json!({"id":id,"error":"LOCK_UNAVAILABLE"}),
        };
        self.leases.insert(
            key.clone(),
            Lease {
                uart: None,
                can: None,
                attempted: false,
                _lock: lock,
                owner: id.to_owned(),
                expires: now + Duration::from_millis(ttl),
            },
        );
        json!({"id":id,"result":{"state":"reserved"}})
    }
}
