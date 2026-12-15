//! 电脑发现、双向核对配对与可信宿主 RPC；数据库只在节点入口线程写入。
//! Created on 2026-10-28
//! @author: https://github.com/Linmoqian
use super::{
    log,
    secure_transport::{self as tls, Credentials},
    types::*,
    Node,
};
use crate::model::{Action, Error, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    net::TcpListener,
    sync::{mpsc, Arc},
    thread,
    time::{Duration, Instant},
};
const SERVICE: &str = "_yunfeng-team._tcp.local.";
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Trusted {
    pub id: String,
    pub name: String,
    pub address: String,
    pub fingerprint: String,
    #[serde(default)]
    pub generation: String,
    #[serde(default)]
    pub allowed: bool,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Pair {
    #[serde(skip)]
    nonce: String,
    #[serde(skip)]
    commitment: String,
    id: String,
    peer: Trusted,
    code: String,
    expires: i64,
    confirmed: bool,
    remote_confirmed: bool,
}
struct Incoming {
    fingerprint: String,
    remote: std::net::IpAddr,
    body: Value,
    reply: mpsc::SyncSender<Value>,
}
struct Job {
    peer: Trusted,
    body: Value,
    session: Option<String>,
}
struct Done {
    elapsed: Duration,
    peer: Trusted,
    reply: Result<Value>,
    session: Option<String>,
}
pub(super) struct Network {
    deliveries: program_transport::Inbox,
    credentials: Credentials,
    requests: mpsc::Receiver<Incoming>,
    stop: Arc<std::sync::atomic::AtomicBool>,
    incoming: Option<thread::JoinHandle<()>>,
    daemon: mdns_sd::ServiceDaemon,
    discoveries: mdns_sd::Receiver<mdns_sd::ServiceEvent>,
    candidates: BTreeMap<String, Trusted>,
    candidate_seen: BTreeMap<String, Instant>,
    endpoints: Vec<String>,
    monitor: mdns_sd::Receiver<mdns_sd::DaemonEvent>,
    pairs: BTreeMap<String, Pair>,
    jobs: Option<mpsc::SyncSender<Job>>,
    done: mpsc::Receiver<Done>,
    worker: Option<thread::JoinHandle<()>>,
    due: Instant,
    busy: bool,
    pub error: Option<String>,
    pub address: String,
}
impl Drop for Network {
    fn drop(&mut self) {
        self.stop.store(true, std::sync::atomic::Ordering::Relaxed);
        let _ = self.daemon.shutdown();
        if let Some(w) = self.incoming.take() {
            let _ = w.join();
        }
        self.jobs.take();
        if let Some(w) = self.worker.take() {
            let _ = w.join();
        }
    }
}
#[path = "network_dispatch.rs"]
mod network_dispatch;
#[path = "network_exchange.rs"]
mod network_exchange;
#[path = "network_pairing.rs"]
mod network_pairing;
#[path = "network_runtime.rs"]
mod network_runtime;
#[path = "network_start.rs"]
mod network_start;
#[path = "program_transport.rs"]
mod program_transport;
impl Node {
    pub(in crate::node) fn trusted(&self) -> Result<Vec<Trusted>> {
        let mut q = self
            .store
            .db
            .prepare("SELECT data FROM node_trust")
            .map_err(Error::storage)?;
        let rows = q
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(Error::storage)?;
        rows.map(|r| serde_json::from_str(&r.map_err(Error::storage)?).map_err(Error::storage))
            .collect()
    }
    pub(in crate::node) fn remember_trust(&self, p: &Trusted) -> Result<()> {
        self.store
            .db
            .execute(
                "INSERT OR REPLACE INTO node_trust VALUES (?1,?2)",
                rusqlite::params![p.id, serde_json::to_string(p).map_err(Error::storage)?],
            )
            .map_err(Error::storage)?;
        Ok(())
    }
    pub(in crate::node) fn network_view(&self) -> Result<Value> {
        let Some(n) = &self.network else {
            return Ok(Value::Null);
        };
        Ok(
            json!({"address":n.address,"endpoints":n.endpoints,"candidates":n.candidates.values().collect::<Vec<_>>(),"pairings":n.pairs.values().collect::<Vec<_>>(),"trusted":self.trusted()?,"error":n.error}),
        )
    }
}

fn pair_code(a: &str, af: &str, an: &str, b: &str, bf: &str, bn: &str) -> String {
    let bytes = Sha256::digest(format!("yunfeng-pair-v1|{a}|{af}|{an}|{b}|{bf}|{bn}"));
    format!(
        "{:03}-{:03}",
        u32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) % 1000,
        u32::from_be_bytes([bytes[4], bytes[5], bytes[6], bytes[7]]) % 1000
    )
}

#[cfg(test)]
#[path = "network_tests.rs"]
mod tests;
