//! 可信电脑网络模块；沿用节点入口线程的存储权威。
//! Created on 2026-10-28
//! @author: https://github.com/Linmoqian
use super::*;
impl Node {
    pub(in crate::node) fn secure_handle(
        &mut self,
        fp: &str,
        remote: std::net::IpAddr,
        body: Value,
    ) -> Result<Value> {
        let op = body["op"].as_str().ok_or_else(input)?;
        let id = body["id"].as_str().ok_or_else(input)?;
        crate::model::uuid(id)?;
        if op == "pair" {
            if self.trusted()?.iter().any(|p| p.id == id) {
                return Err(Error::new(
                    "NODE_ALREADY_TRUSTED",
                    "电脑已配对，重新配对前请先撤销原信任",
                ));
            }
            if id == self.identity.id {
                return Err(input());
            }
            let name = crate::model::name(body["name"].as_str().ok_or_else(input)?)?;
            let commitment = body["commitment"].as_str().ok_or_else(input)?;
            secret(commitment)?;
            let port =
                u16::try_from(body["port"].as_u64().ok_or_else(input)?).map_err(|_| input())?;
            if port == 0 {
                return Err(input());
            }
            let n = self.network.as_mut().ok_or_else(input)?;
            n.pairs.retain(|_, p| p.expires > now().unwrap_or(i64::MAX));
            if n.pairs.len() >= 16 {
                return Err(Error::new("COLLAB_LIMIT", "待核对电脑过多"));
            }
            let local_nonce = token();
            let local_fp = tls::fingerprint(&n.credentials.cert);
            let session = uuid::Uuid::new_v4().to_string();
            let code = String::new();
            n.pairs.insert(
                session.clone(),
                Pair {
                    nonce: local_nonce.clone(),
                    commitment: commitment.into(),
                    id: session.clone(),
                    peer: Trusted {
                        id: id.into(),
                        name,
                        address: format!("https://{}", std::net::SocketAddr::new(remote, port)),
                        fingerprint: fp.into(),
                        generation: session.clone(),
                        allowed: false,
                    },
                    code,
                    expires: now()? + 120_000,
                    confirmed: false,
                    remote_confirmed: false,
                },
            );
            return Ok(
                json!({"session":session,"commitment":tls::fingerprint(format!("{}|{}|{}",self.identity.id,local_fp,local_nonce).as_bytes()),"peer":{"id":self.identity.id,"name":self.identity.name,"address":n.address,"fingerprint":local_fp,"generation":session,"allowed":false}}),
            );
        }
        if op == "reveal" {
            let n = self.network.as_mut().ok_or_else(input)?;
            let p = n
                .pairs
                .get_mut(body["session"].as_str().ok_or_else(input)?)
                .ok_or_else(denied)?;
            let nonce = body["nonce"].as_str().ok_or_else(input)?;
            secret(nonce)?;
            if p.expires < now()?
                || p.peer.id != id
                || p.peer.fingerprint != fp
                || p.commitment != tls::fingerprint(format!("{id}|{fp}|{nonce}").as_bytes())
            {
                return Err(denied());
            }
            p.code = pair_code(
                id,
                fp,
                nonce,
                &self.identity.id,
                &tls::fingerprint(&n.credentials.cert),
                &p.nonce,
            );
            return Ok(json!({"nonce":p.nonce}));
        }
        if op == "confirm" {
            let session = body["session"].as_str().ok_or_else(input)?;
            let n = self.network.as_mut().ok_or_else(input)?;
            let p = n.pairs.get_mut(session).ok_or_else(denied)?;
            if p.expires < now()? || p.peer.id != id || p.peer.fingerprint != fp {
                return Err(denied());
            };
            p.remote_confirmed = body["confirmed"] == true;
            let p = p.clone();
            if p.confirmed && p.remote_confirmed {
                self.promote_pair(&p)?;
            }
            return Ok(json!({"confirmed":p.confirmed}));
        }
        let peer = self
            .trusted()?
            .into_iter()
            .find(|p| p.id == id && p.fingerprint == fp)
            .ok_or_else(denied)?;
        match op {
            "program" => self.receive_program(&peer, &body),
            "exchange" => {
                self.import_secure(&peer, &body, Duration::ZERO)?;
                self.secure_body()
            }
            "relation" => {
                if body["team"].as_str() != Some(self.team()?.as_str())
                    || !self.ownership()?.relationship_management_allowed
                    || !self
                        .store
                        .snapshot()?
                        .participants
                        .iter()
                        .any(|m| m.node_id == peer.id && m.profile.enabled)
                {
                    return Err(denied());
                }
                let relation: crate::relations::Relation =
                    serde_json::from_value(body["relation"].clone()).map_err(|_| input())?;
                let member =
                    crate::members::find(&self.store.db, &self.team()?, &relation.member_id)?
                        .ok_or_else(input)?;
                if member.node_id != self.identity.id
                    || member.profile.kind != crate::members::MemberKind::Agent
                {
                    return Err(denied());
                }
                let ownership = self.ownership()?;
                let owner = ownership.owner_id.as_deref().ok_or_else(denied)?;
                if !crate::members::find(&self.store.db, &self.team()?, owner)?.is_some_and(|m| {
                    m.profile.enabled
                        && m.node_id == self.identity.id
                        && m.profile.kind == crate::members::MemberKind::Human
                }) {
                    return Err(denied());
                }
                self.command(Command::Relation { relation })?;
                self.secure_body()
            }
            _ => Err(denied()),
        }
    }
}
