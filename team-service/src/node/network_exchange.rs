//! 可信电脑网络模块；沿用节点入口线程的存储权威。
//! Created on 2026-10-28
//! @author: https://github.com/Linmoqian
use super::*;
impl Node {
    pub(in crate::node) fn secure_body(&self) -> Result<Value> {
        let team = self.store.snapshot()?.team;
        let events = match &team {
            Some(t) => log::events(&self.store, &t.id)?
                .into_iter()
                .filter(|e| e.origin == self.identity.id)
                .collect::<Vec<_>>(),
            None => vec![],
        };
        let presence = team
            .as_ref()
            .map(|t| {
                self.store
                    .presence
                    .export(&t.id)
                    .into_iter()
                    .filter(|p| p.origin == self.identity.id)
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        Ok(
            json!({"op":"exchange","id":self.identity.id,"team":team.map(|t|t.id),"events":events,"presence":presence,"allowed":self.ownership()?.relationship_management_allowed,"relationSources":self.relation_sources()?}),
        )
    }
    pub(in crate::node) fn import_secure(
        &mut self,
        peer: &Trusted,
        body: &Value,
        elapsed: Duration,
    ) -> Result<()> {
        if !self.trusted()?.iter().any(|p| {
            p.id == peer.id && p.fingerprint == peer.fingerprint && p.generation == peer.generation
        }) {
            return Err(denied());
        }
        if body["id"].as_str() != Some(peer.id.as_str()) {
            return Err(denied());
        }
        let remote = body["team"].as_str();
        let local = self.store.snapshot()?.team;
        if let Some(team) = remote {
            crate::model::uuid(team)?;
            if local.as_ref().is_some_and(|t| t.id != team) {
                return Err(Error::new(
                    "NODE_TEAM_CONFLICT",
                    "两台电脑已有不同团队，请保留数据并手动选择团队后再连接",
                ));
            }
            let events: Vec<Event> =
                serde_json::from_value(body["events"].clone()).map_err(|_| input())?;
            if events.iter().any(|e| e.origin != peer.id || e.team != team) {
                return Err(denied());
            }
            let presence: Vec<crate::presence::Heartbeat> =
                serde_json::from_value(body.get("presence").cloned().unwrap_or(json!([])))
                    .map_err(|_| input())?;
            if presence.iter().any(|p| p.origin != peer.id) {
                return Err(denied());
            }
            let batch = Exchange {
                from: peer.id.clone(),
                team: team.into(),
                events: vec![],
                presence,
            };
            super::super::presence::validate(&batch)?;
            // 已有成员不能被另一个经过认证的宿主重新声明。
            for event in &events {
                if let Mutation::Member { member } = &event.change {
                    if member.node_id != peer.id
                        || crate::members::find(&self.store.db, team, &member.id)?
                            .is_some_and(|old| old.node_id != peer.id)
                    {
                        return Err(denied());
                    }
                }
            }
            if local.is_none()
                && !events
                    .iter()
                    .any(|e| matches!(e.change, Mutation::Team { .. }))
            {
                return Err(Error::new(
                    "NODE_TEAM_ROOT",
                    "请先与团队创建电脑配对，以验证团队来源",
                ));
            }
            self.store.atomic(|s| {
                log::merge(s, team, &events)?;
                for heartbeat in &batch.presence {
                    if crate::members::find(&s.db, team, &heartbeat.member_id)?
                        .is_none_or(|m| m.node_id != peer.id)
                    {
                        return Err(denied());
                    }
                }
                if local.is_none() {
                    s.action(Action::Activate {
                        id: team.to_owned(),
                    })?;
                    let member = crate::members::seed(
                        &s.db,
                        team,
                        &self.identity.id,
                        &self.identity.name,
                        false,
                    )?;
                    log::publish(
                        s,
                        &self.identity.id,
                        team,
                        uuid::Uuid::new_v4().to_string(),
                        Mutation::Member { member },
                    )?;
                }
                Ok(())
            })?;
            self.store
                .presence
                .receive(team, &self.identity.id, &batch.presence, elapsed);
        }
        if remote.is_none() && local.is_none() && self.identity.id < peer.id {
            self.command(Command::Create {
                name: "自动协作团队".into(),
            })?;
        }
        if let Some(sources) = body["relationSources"].as_object() {
            if let Ok(team) = self.team() {
                for (member, source) in sources {
                    if let Some(source) = source
                        .as_str()
                        .filter(|s| matches!(*s, "manual" | "automatic"))
                    {
                        if crate::members::find(&self.store.db, &team, member)?
                            .is_some_and(|m| m.node_id == peer.id)
                        {
                            self.store
                                .db
                                .execute(
                                    "INSERT OR REPLACE INTO node_relation_source VALUES (?1,?2,?3)",
                                    rusqlite::params![team, member, source],
                                )
                                .map_err(Error::storage)?;
                        }
                    }
                }
            }
        }
        let mut updated = peer.clone();
        updated.allowed = body["allowed"].as_bool().unwrap_or(false);
        self.remember_trust(&updated)?;
        if self.ownership()?.relationship_management_allowed && self.team().is_ok() {
            self.auto_group()?;
        }
        Ok(())
    }
    pub(in crate::node) fn remote_relation(
        &mut self,
        node: &str,
        relation: &crate::relations::Relation,
    ) -> Result<()> {
        let peer = self
            .trusted()?
            .into_iter()
            .find(|p| p.id == node)
            .ok_or_else(denied)?;
        let started = Instant::now();
        let (_, reply) = self.call_secure(
            &peer.address,
            Some(peer.fingerprint.clone()),
            &json!({"op":"relation","id":self.identity.id,"team":self.team()?,"relation":relation}),
        )?;
        self.import_secure(&peer, &reply, started.elapsed())
    }
    pub(in crate::node) fn call_secure(
        &mut self,
        address: &str,
        pin: Option<String>,
        body: &Value,
    ) -> Result<(String, Value)> {
        let credentials = self.network.as_ref().ok_or_else(input)?.credentials.clone();
        thread::scope(|scope| {
            let (tx, rx) = mpsc::sync_channel(1);
            scope.spawn(move || {
                let _ = tx.send(credentials.call(address, pin, body));
            });
            loop {
                match rx.try_recv() {
                    Ok(result) => return result,
                    Err(mpsc::TryRecvError::Disconnected) => return Err(network("worker")),
                    Err(_) => {
                        self.network_tick()?;
                        thread::sleep(Duration::from_millis(10));
                    }
                }
            }
        })
    }
}
