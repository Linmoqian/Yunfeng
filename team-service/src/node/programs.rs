//! 程序自报的当前能力目录，仅向成员本人和直属上级公开，不能授予设备权限。
//! Created on 2026-12-17
//! @author: https://github.com/Linmoqian
use super::{
    types::{denied, input},
    Node,
};
use crate::{
    members::{Member, MemberKind},
    model::Result,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::time::{Duration, Instant};

pub(super) struct Registration {
    catalog: Catalog,
    updated: Instant,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Catalog {
    version: String,
    capabilities: Vec<Capability>,
    resources: Vec<Resource>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Capability {
    id: String,
    effect: Effect,
    cancellable: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
enum Effect {
    Read,
    Write,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Resource {
    id: String,
    kind: String,
    capabilities: Vec<String>,
}

fn valid_id(id: &str) -> bool {
    (1..=96).contains(&id.len())
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_.:".contains(&c))
}

impl Catalog {
    pub(super) fn capability_names(&self) -> Vec<String> {
        self.capabilities
            .iter()
            .map(|entry| entry.id.clone())
            .collect()
    }

    fn validate(&self) -> Result<()> {
        let mut actions = HashSet::new();
        let mut resources = HashSet::new();
        if !valid_id(&self.version)
            || self.capabilities.len() > 64
            || self.resources.len() > 128
            || self
                .capabilities
                .iter()
                .any(|c| !valid_id(&c.id) || !actions.insert(&c.id))
        {
            return Err(input());
        }
        for r in &self.resources {
            let mut used = HashSet::new();
            if !valid_id(&r.id)
                || !valid_id(&r.kind)
                || !resources.insert(&r.id)
                || r.capabilities
                    .iter()
                    .any(|id| !actions.contains(id) || !used.insert(id))
            {
                return Err(input());
            }
        }
        // 多实例查询共享一个响应，限制单个目录占用的空间。
        if serde_json::to_vec(self).map_err(|_| input())?.len() > 32 * 1024 {
            return Err(input());
        }
        Ok(())
    }
}

impl Node {
    pub(super) fn publish_program(&mut self, member: &Member, catalog: Catalog) -> Result<Value> {
        if member.profile.kind != MemberKind::Program {
            return Err(denied());
        }
        catalog.validate()?;
        let team = self.team()?;
        super::presence::report(
            &mut self.store,
            &team,
            member,
            crate::presence::Activity::Online,
        )?;
        self.programs.insert(
            member.id.clone(),
            Registration {
                catalog,
                updated: Instant::now(),
            },
        );
        Ok(json!({"memberId":member.id}))
    }

    // 普通成员心跳无法延长实例自报的目录租约。
    pub(super) fn current_program(&self, m: &Member, status: &str) -> Option<&Catalog> {
        self.programs
            .get(&m.id)
            .filter(|r| {
                m.node_id == self.identity.id
                    && r.updated.elapsed() < Duration::from_secs(90)
                    && !matches!(status, "unknown" | "offline")
            })
            .map(|r| &r.catalog)
    }

    pub(super) fn list_programs(&self, caller: &Member) -> Result<Value> {
        let children = self.member_children(caller)?;
        let team = self.team()?;
        let mut rows = Vec::new();
        for m in std::iter::once(caller).chain(&children) {
            if m.profile.kind == MemberKind::Program && m.profile.enabled {
                let presence = self.store.presence.view(&team, &m.id);
                let catalog = self.current_program(m, presence.status);
                rows.push(
                    json!({"memberId":m.id, "nodeId":m.node_id, "catalog":catalog,
                    "presence":presence,"available":catalog.is_some()}),
                );
            }
        }
        Ok(Value::Array(rows))
    }
}
