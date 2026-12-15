//! 自动配置本宿主 Agent 的直属关系；人工配置优先，全部更新事务提交。
//! Created on 2026-10-28
//! @author: https://github.com/Linmoqian
use super::{log, types::*, Node};
use crate::{
    members::MemberKind,
    model::{Error, Result},
    relations::Relation,
};
use rusqlite::params;

impl Node {
    pub(super) fn auto_group(&mut self) -> Result<()> {
        let ownership = self.ownership()?;
        if !ownership.relationship_management_allowed {
            return Err(denied());
        }
        let snapshot = self.store.snapshot()?;
        let team = self.team()?;
        let owner = snapshot
            .participants
            .iter()
            .find(|m| {
                Some(&m.id) == ownership.owner_id.as_ref()
                    && m.node_id == self.identity.id
                    && m.profile.enabled
                    && m.profile.kind == MemberKind::Human
            })
            .ok_or_else(denied)?;
        let mut changes = vec![];
        for agent in snapshot.participants.iter().filter(|m| {
            m.node_id == self.identity.id
                && m.profile.enabled
                && m.profile.kind == MemberKind::Agent
        }) {
            // 包括显式解除上级的历史关系，不能把人工选择的独立成员重新收编。
            if snapshot.relations.iter().any(|r| r.member_id == agent.id) {
                continue;
            }
            let skills = agent
                .profile
                .assistant
                .as_ref()
                .map(|a| a.skills.as_slice())
                .unwrap_or_default();
            let parent = snapshot
                .participants
                .iter()
                .filter(|m| m.profile.enabled && m.profile.kind == MemberKind::Human)
                .max_by_key(|m| {
                    (
                        skills
                            .iter()
                            .filter(|s| {
                                !s.is_empty()
                                    && m.profile.summary.to_lowercase().contains(&s.to_lowercase())
                            })
                            .count(),
                        m.id == owner.id,
                        std::cmp::Reverse(&m.id),
                    )
                })
                .unwrap_or(owner);
            let relation = Relation {
                member_id: agent.id.clone(),
                parent_id: Some(parent.id.clone()),
            };
            if !crate::relations::cycle(&self.store.db, &team, &relation)? {
                changes.push(relation);
            }
        }
        let node = self.identity.id.clone();
        self.store.atomic(|store| {
            for relation in changes {
                if crate::relations::cycle(&store.db, &team, &relation)? { continue; }
                let member = relation.member_id.clone();
                log::publish(store, &node, &team, uuid::Uuid::new_v4().to_string(), Mutation::Relation { relation })?;
                store.db.execute("INSERT OR REPLACE INTO node_relation_source(team,member,source) VALUES (?1,?2,'automatic')", params![team,member]).map_err(Error::storage)?;
            }
            Ok(())
        })
    }
}
