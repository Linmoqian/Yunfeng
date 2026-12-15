//! 可信电脑网络模块；沿用节点入口线程的存储权威。
//! Created on 2026-10-28
//! @author: https://github.com/Linmoqian
use super::*;
impl Node {
    pub(in crate::node) fn start_network(&mut self) -> Result<()> {
        self.store.db.execute_batch("CREATE TABLE IF NOT EXISTS node_tls(singleton INTEGER PRIMARY KEY,cert BLOB NOT NULL,key BLOB NOT NULL);CREATE TABLE IF NOT EXISTS node_trust(id TEXT PRIMARY KEY,data TEXT NOT NULL);").map_err(Error::storage)?;
        let saved =
            self.store
                .db
                .query_row("SELECT cert,key FROM node_tls WHERE singleton=1", [], |r| {
                    Ok(Credentials {
                        cert: r.get(0)?,
                        key: r.get(1)?,
                    })
                });
        let credentials = match saved {
            Ok(c) => c,
            Err(rusqlite::Error::QueryReturnedNoRows) => {
                let c = rcgen::generate_simple_self_signed(vec!["yunfeng.local".into()])
                    .map_err(Error::storage)?;
                let c = Credentials {
                    cert: c.cert.der().to_vec(),
                    key: c.key_pair.serialize_der(),
                };
                self.store
                    .db
                    .execute(
                        "INSERT INTO node_tls VALUES (1,?1,?2)",
                        rusqlite::params![c.cert, c.key],
                    )
                    .map_err(Error::storage)?;
                c
            }
            Err(e) => return Err(Error::storage(e)),
        };
        self.store.db.execute_batch("CREATE TABLE IF NOT EXISTS node_network_config(singleton INTEGER PRIMARY KEY,port INTEGER NOT NULL);").map_err(Error::storage)?;
        let port: u16 = self
            .store
            .db
            .query_row(
                "SELECT port FROM node_network_config WHERE singleton=1",
                [],
                |r| r.get(0),
            )
            .unwrap_or(0);
        let bind =
            std::env::var("YUNFENG_TEAM_TLS_BIND").unwrap_or_else(|_| format!("0.0.0.0:{port}"));
        let listener = TcpListener::bind(&bind).map_err(network)?;
        listener.set_nonblocking(true).map_err(network)?;
        let port = listener.local_addr().map_err(network)?.port();
        self.store
            .db
            .execute(
                "INSERT OR REPLACE INTO node_network_config VALUES (1,?1)",
                [port],
            )
            .map_err(Error::storage)?;
        let daemon = mdns_sd::ServiceDaemon::new().map_err(network)?;
        let props = [
            ("id", self.identity.id.as_str()),
            ("name", self.identity.name.as_str()),
        ];
        let info = mdns_sd::ServiceInfo::new(
            SERVICE,
            &self.identity.id,
            &format!("{}.local.", self.identity.id),
            "",
            port,
            &props[..],
        )
        .map_err(network)?
        .enable_addr_auto();
        daemon.register(info).map_err(network)?;
        let discoveries = daemon.browse(SERVICE).map_err(network)?;
        let monitor = daemon.monitor().map_err(network)?;
        let (jobs, rx) = mpsc::sync_channel::<Job>(1);
        let (tx, done) = mpsc::sync_channel(1);
        let c = credentials.clone();
        let worker = thread::Builder::new()
            .name("team-secure-sync".into())
            .spawn(move || {
                while let Ok(job) = rx.recv() {
                    let started = Instant::now();
                    let reply = c
                        .call(
                            &job.peer.address,
                            Some(job.peer.fingerprint.clone()),
                            &job.body,
                        )
                        .map(|(_, v)| v);
                    if tx
                        .send(Done {
                            elapsed: started.elapsed(),
                            peer: job.peer,
                            reply,
                            session: job.session,
                        })
                        .is_err()
                    {
                        break;
                    }
                }
            })
            .map_err(Error::storage)?;
        let config = credentials.server()?;
        let (tx, requests) = mpsc::sync_channel(1);
        let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let stopped = stop.clone();
        let incoming = thread::Builder::new()
            .name("team-tls-incoming".into())
            .spawn(move || {
                while !stopped.load(std::sync::atomic::Ordering::Relaxed) {
                    match listener.accept() {
                        Ok((tcp, remote)) => {
                            if tcp.set_nonblocking(false).is_err() {
                                continue;
                            }
                            if let Ok(conn) = rustls::ServerConnection::new(config.clone()) {
                                let mut stream =
                                    rustls::StreamOwned::new(conn, tls::DeadlineSocket::new(tcp));
                                if let Ok(body) = tls::read(&mut stream) {
                                    if let Some(cert) =
                                        stream.conn.peer_certificates().and_then(|c| c.first())
                                    {
                                        let fingerprint = tls::fingerprint(cert.as_ref());
                                        let (reply, rx) = mpsc::sync_channel(1);
                                        if tx
                                            .try_send(Incoming {
                                                fingerprint,
                                                remote: remote.ip(),
                                                body,
                                                reply,
                                            })
                                            .is_ok()
                                        {
                                            if let Ok(value) =
                                                rx.recv_timeout(Duration::from_secs(3))
                                            {
                                                let _ = tls::write(&mut stream, &value);
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        Err(_) => thread::sleep(Duration::from_millis(20)),
                    }
                }
            })
            .map_err(Error::storage)?;
        self.network = Some(Network {
            deliveries: Default::default(),
            credentials,
            requests,
            stop,
            incoming: Some(incoming),
            daemon,
            discoveries,
            candidates: BTreeMap::new(),
            candidate_seen: BTreeMap::new(),
            endpoints: vec![],
            monitor,
            pairs: BTreeMap::new(),
            jobs: Some(jobs),
            done,
            worker: Some(worker),
            due: Instant::now(),
            busy: false,
            error: None,
            address: format!("https://127.0.0.1:{port}"),
        });
        self.program_control = Some(Node::program_transport);
        Ok(())
    }
}
