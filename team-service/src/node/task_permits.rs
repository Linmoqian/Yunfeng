//! 本机成员授权一次任务操作。凭据只保存在内存中，使用时向宿主核实权限。
//! Created on 2026-12-17
//! @author: https://github.com/Linmoqian
use super::{types::*, Node};
use crate::{members, model::Result};
use serde_json::{json, Value};
use std::time::{Duration, Instant};

const LIFETIME: Duration = Duration::from_secs(30);

pub(super) struct Permit {
    pub member_id: String,
    team: String,
    digest: String,
    issued: Instant,
}

impl Node {
    // 只对本次提交的责任链作出判断，不把上级、邻居或其他团队信息返回给成员。
    fn task_scope(&self, team: &str, member: &members::Member, requested: &Value) -> Result<bool> {
        let Some(path) = requested.as_array() else {
            return Ok(false);
        };
        if path.len() > 4 || path.is_empty() {
            return Ok(path.is_empty());
        }
        let relations = crate::relations::list(&self.store.db, team)?;
        let mut current = member.id.as_str();
        for (level, manager) in path.iter().enumerate() {
            let Some(id) = manager.as_str() else {
                return Ok(false);
            };
            if level == 0 && current == id {
                continue;
            }
            if !relations
                .iter()
                .any(|r| r.member_id == current && r.parent_id.as_deref() == Some(id))
            {
                return Ok(false);
            }
            let editor = members::find(&self.store.db, team, id)?.is_some_and(|m| {
                m.node_id == self.identity.id
                    && m.profile.enabled
                    && m.profile.access == members::Access::Editor
            });
            if !editor {
                return Ok(false);
            }
            current = id;
        }
        Ok(true)
    }

    fn task_directory(&self, team: &str, actor: &members::Member) -> Result<Vec<Value>> {
        let direct = self.member_children(actor)?;
        let visible = std::iter::once(actor)
            .chain(&direct)
            .filter(|m| m.profile.enabled && m.node_id == self.identity.id)
            .map(|m| {
                let presence = self.store.presence.view(team, &m.id);
                let declared = match (&m.profile.assistant, &m.profile.robot) {
                    (Some(a), _) => a.skills.clone(),
                    (_, Some(r)) => r.capabilities.clone(),
                    _ if m.profile.kind == members::MemberKind::Program => self
                        .current_program(m, presence.status)
                        .map(|catalog| catalog.capability_names())
                        .unwrap_or_default(),
                    _ => vec![],
                };
                json!({
                    "memberId":m.id, "nodeId":m.node_id, "name":m.profile.name,
                    "access":m.profile.access, "kind":m.profile.kind,
                    "presence":presence, "declared":declared
                })
            })
            .collect();
        Ok(visible)
    }

    pub(super) fn task_permit(
        &mut self,
        member: &members::Member,
        digest: String,
    ) -> Result<Value> {
        secret(&digest)?;
        self.task_permits
            .retain(|_, p| p.issued.elapsed() < LIFETIME);
        if self.task_permits.len() >= 256 {
            return Err(denied());
        }
        let key = token();
        let permit = Permit {
            member_id: member.id.clone(),
            team: self.team()?,
            digest,
            issued: Instant::now(),
        };
        self.task_permits.insert(key.clone(), permit);
        Ok(json!({ "permit": key }))
    }

    pub(super) fn redeem_task(&mut self, key: &str, request: Value) -> Result<Value> {
        let grant = self.task_permits.remove(key).ok_or_else(denied)?;
        if grant.issued.elapsed() >= LIFETIME || request["digest"] != grant.digest {
            return Err(denied());
        }
        if grant.team != self.team()? {
            return Err(denied());
        }
        let member = members::find(&self.store.db, &grant.team, &grant.member_id)?
            .filter(|m| m.node_id == self.identity.id && m.profile.enabled)
            .ok_or_else(denied)?;
        Ok(json!({
            "memberId": member.id, "nodeId": member.node_id, "teamId": grant.team,
            "access": member.profile.access, "kind": member.profile.kind,
            "scopeGranted": self.task_scope(&grant.team, &member, &request["scope"])?,
            "visible": self.task_directory(&grant.team, &member)?
        }))
    }
}
