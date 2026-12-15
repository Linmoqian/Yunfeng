//! 可信电脑网络模块；沿用节点入口线程的存储权威。
//! Created on 2026-10-28
//! @author: https://github.com/Linmoqian
use super::*;
impl Node {
    pub(in crate::node) fn network_tick(&mut self) -> Result<()> {
        if self.network.is_none() {
            return Ok(());
        }
        // 接收先于发送；一个在途请求和一个接收槽，失败只更新诊断。
        if let Ok(request) = self.network.as_ref().ok_or_else(input)?.requests.try_recv() {
            let value = self
                .secure_handle(&request.fingerprint, request.remote, request.body)
                .unwrap_or_else(|e| json!({"error":{"code":e.code,"message":e.message}}));
            let _ = request.reply.try_send(value);
        }
        let done = self.network.as_ref().ok_or_else(input)?.done.try_recv();
        if let Ok(done) = done {
            self.network.as_mut().ok_or_else(input)?.busy = false;
            let result = done.reply.and_then(|v| {
                if v.get("confirmed").is_some() {
                    let mut save = None;
                    for p in self.network.as_mut().ok_or_else(input)?.pairs.values_mut() {
                        if Some(&p.id) == done.session.as_ref()
                            && p.peer.id == done.peer.id
                            && p.peer.fingerprint == done.peer.fingerprint
                            && p.peer.generation == done.peer.generation
                            && p.expires > now()?
                            && p.confirmed
                        {
                            p.remote_confirmed = v["confirmed"] == true;
                            if p.remote_confirmed {
                                save = Some(p.clone());
                            }
                        }
                    }
                    if let Some(peer) = save {
                        self.promote_pair(&peer)?;
                    }
                    Ok(())
                } else {
                    self.import_secure(&done.peer, &v, done.elapsed)
                }
            });
            self.network.as_mut().ok_or_else(input)?.error =
                result.err().map(|e| e.message.to_string());
        }
        self.discover_tick()?;
        let n = self.network.as_ref().ok_or_else(input)?;
        if n.busy || n.due > Instant::now() {
            return Ok(());
        }
        let pair = n
            .pairs
            .values()
            .find(|p| p.confirmed && !p.remote_confirmed && p.expires > now().unwrap_or(i64::MAX))
            .cloned();
        let job = if let Some(p) = pair {
            Some(Job {
                session: Some(p.id.clone()),
                peer: p.peer,
                body: json!({"op":"confirm","id":self.identity.id,"session":p.id,"confirmed":true}),
            })
        } else {
            let peers = self.trusted()?;
            if peers.is_empty() {
                None
            } else {
                let index = self.network_cursor % peers.len();
                self.network_cursor += 1;
                {
                    let mut peer = peers[index].clone();
                    // 回环配对的服务可能只监听本机，不能用局域网发现地址覆盖。
                    let local = tls::endpoint(&peer.address)?
                        .parse::<std::net::SocketAddr>()
                        .is_ok_and(|addr| addr.ip().is_loopback());
                    if let Some(c) = n.candidates.values().find(|c| !local && c.id == peer.id) {
                        peer.address = c.address.clone();
                    }
                    Some(Job {
                        peer,
                        body: self.secure_body()?,
                        session: None,
                    })
                }
            }
        };
        let n = self.network.as_mut().ok_or_else(input)?;
        n.due = Instant::now() + Duration::from_secs(2);
        if let Some(job) = job {
            if n.jobs.as_ref().ok_or_else(input)?.try_send(job).is_ok() {
                n.busy = true;
            }
        }
        Ok(())
    }
    pub(in crate::node) fn discover_tick(&mut self) -> Result<()> {
        let n = self.network.as_mut().ok_or_else(input)?;
        for _ in 0..64 {
            let Ok(event) = n.discoveries.try_recv() else {
                break;
            };
            match event {
                mdns_sd::ServiceEvent::ServiceResolved(info) => {
                    let Some(id) = info.get_property_val_str("id") else {
                        continue;
                    };
                    if id == self.identity.id {
                        n.endpoints = info
                            .get_addresses()
                            .iter()
                            .map(|ip| {
                                format!(
                                    "https://{}",
                                    std::net::SocketAddr::new(*ip, info.get_port())
                                )
                            })
                            .collect();
                        continue;
                    }
                    if crate::model::uuid(id).is_err() {
                        continue;
                    };
                    if let Some(ip) = info.get_addresses().iter().find(|ip| ip.is_ipv4()) {
                        let candidate = Trusted {
                            id: id.into(),
                            name: info.get_property_val_str("name").unwrap_or("电脑").into(),
                            address: format!(
                                "https://{}",
                                std::net::SocketAddr::new(*ip, info.get_port())
                            ),
                            fingerprint: String::new(),
                            generation: String::new(),
                            allowed: false,
                        };
                        if n.candidates.len() < 128
                            || n.candidates.contains_key(info.get_fullname())
                        {
                            n.candidate_seen
                                .insert(info.get_fullname().into(), Instant::now());
                            n.candidates.insert(info.get_fullname().into(), candidate);
                        }
                    }
                }
                mdns_sd::ServiceEvent::ServiceRemoved(_, name) => {
                    n.candidates.remove(&name);
                }
                _ => {}
            }
        }
        n.candidate_seen
            .retain(|_, seen| seen.elapsed() < Duration::from_secs(120));
        n.candidates
            .retain(|id, _| n.candidate_seen.contains_key(id));
        for _ in 0..16 {
            match n.monitor.try_recv() {
                Ok(mdns_sd::DaemonEvent::Error(_)) => {
                    n.error = Some("局域网发现不可用，可使用电脑地址连接".into())
                }
                Ok(_) => {}
                Err(_) => break,
            }
        }
        // 地址变化只更新连接位置，证书固定校验仍是最终身份依据。
        Ok(())
    }
}
