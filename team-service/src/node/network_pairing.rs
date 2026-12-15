//! 可信电脑网络模块；沿用节点入口线程的存储权威。
//! Created on 2026-10-28
//! @author: https://github.com/Linmoqian
use super::*;
impl Node {
    pub(in crate::node) fn network_control(
        &mut self,
        operation: &str,
        address: Option<String>,
        id: Option<String>,
        code: Option<String>,
    ) -> Result<Value> {
        match operation {
            "pair" => {
                let address = address.ok_or_else(input)?;
                tls::endpoint(&address)?;
                let n = self.network.as_ref().ok_or_else(input)?;
                let nonce = token();
                let body = json!({"op":"pair","id":self.identity.id,"name":self.identity.name,"commitment":tls::fingerprint(format!("{}|{}|{}",self.identity.id,tls::fingerprint(&n.credentials.cert),nonce).as_bytes()),"port":url::Url::parse(&n.address).map_err(|_|input())?.port()});
                let local_fp = tls::fingerprint(&n.credentials.cert);
                let (fp, reply) = self.call_secure(&address, None, &body)?;
                let peer: Trusted =
                    serde_json::from_value(reply["peer"].clone()).map_err(|_| input())?;
                crate::model::uuid(&peer.id)?;
                if peer.id == self.identity.id || fp != peer.fingerprint {
                    return Err(denied());
                };
                let session = reply["session"].as_str().ok_or_else(input)?.to_owned();
                let commitment = reply["commitment"].as_str().ok_or_else(input)?.to_owned();
                secret(&commitment)?;
                let (_, reveal) = self.call_secure(
                    &address,
                    Some(fp.clone()),
                    &json!({"op":"reveal","id":self.identity.id,"session":session,"nonce":nonce}),
                )?;
                let remote_nonce = reveal["nonce"].as_str().ok_or_else(input)?;
                secret(remote_nonce)?;
                if commitment
                    != tls::fingerprint(format!("{}|{}|{}", peer.id, fp, remote_nonce).as_bytes())
                {
                    return Err(denied());
                }
                let code = pair_code(
                    &self.identity.id,
                    &local_fp,
                    &nonce,
                    &peer.id,
                    &fp,
                    remote_nonce,
                );
                let pair = Pair {
                    nonce: String::new(),
                    commitment: String::new(),
                    id: session.clone(),
                    peer: Trusted { address, ..peer },
                    code,
                    expires: now()? + 120_000,
                    confirmed: false,
                    remote_confirmed: false,
                };
                self.network
                    .as_mut()
                    .ok_or_else(input)?
                    .pairs
                    .insert(session, pair);
            }
            "confirm" => {
                let n = self.network.as_mut().ok_or_else(input)?;
                let p = n.pairs.get_mut(&id.ok_or_else(input)?).ok_or_else(input)?;
                if p.code.is_empty() || p.expires < now()? || code.as_deref() != Some(&p.code) {
                    return Err(denied());
                };
                p.confirmed = true;
                n.due = Instant::now();
            }
            "revoke" => {
                let id = id.ok_or_else(input)?;
                self.store
                    .db
                    .execute("DELETE FROM node_trust WHERE id=?1", [&id])
                    .map_err(Error::storage)?;
                if let Some(n) = &mut self.network {
                    n.pairs.retain(|_, p| p.peer.id != id);
                }
            }
            "refresh" => {}
            _ => return Err(input()),
        }
        self.snapshot()
    }
    pub(super) fn promote_pair(&mut self, pair: &Pair) -> Result<()> {
        if let Some(existing) = self.trusted()?.into_iter().find(|p| p.id == pair.peer.id) {
            if existing.generation != pair.peer.generation
                || existing.fingerprint != pair.peer.fingerprint
            {
                return Err(denied());
            }
        } else {
            self.remember_trust(&pair.peer)?;
        }
        self.network
            .as_mut()
            .ok_or_else(input)?
            .pairs
            .retain(|id, p| p.peer.id != pair.peer.id || *id == pair.id);
        Ok(())
    }
}
