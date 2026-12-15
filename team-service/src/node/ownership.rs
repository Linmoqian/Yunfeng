//! 本机电脑所有者及团队关系管理授权；仅供持有本机控制凭据的调用方修改。
//! Created on 2026-10-28
//! @author: https://github.com/Linmoqian
use super::{types::*, Node};
use crate::{
    members,
    model::{Error, Result},
};
use rusqlite::params;
use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Ownership {
    pub(super) owner_id: Option<String>,
    pub(super) relationship_management_allowed: bool,
}

pub(super) fn initialize(node: &Node) -> Result<()> {
    node.store.db.execute_batch("CREATE TABLE IF NOT EXISTS node_relation_source(team TEXT NOT NULL,member TEXT NOT NULL,source TEXT NOT NULL,PRIMARY KEY(team,member));").map_err(Error::storage)?;
    node.store.db.execute_batch("CREATE TABLE IF NOT EXISTS node_ownership (singleton INTEGER PRIMARY KEY CHECK(singleton=1), owner_id TEXT, relationship_management_allowed INTEGER NOT NULL CHECK(relationship_management_allowed IN (0,1))); INSERT OR IGNORE INTO node_ownership VALUES (1,NULL,0);").map_err(Error::storage)
}

impl Node {
    pub(super) fn relation_sources(&self) -> Result<std::collections::BTreeMap<String, String>> {
        let Some(team) = self.store.snapshot()?.team else {
            return Ok(Default::default());
        };
        let mut query = self
            .store
            .db
            .prepare("SELECT member,source FROM node_relation_source WHERE team=?1")
            .map_err(Error::storage)?;
        let rows = query
            .query_map([team.id], |row| Ok((row.get(0)?, row.get(1)?)))
            .map_err(Error::storage)?;
        rows.collect::<rusqlite::Result<_>>()
            .map_err(Error::storage)
    }
    pub(super) fn ownership(&self) -> Result<Ownership> {
        self.store.db.query_row("SELECT owner_id, relationship_management_allowed FROM node_ownership WHERE singleton=1", [], |row| Ok(Ownership { owner_id: row.get(0)?, relationship_management_allowed: row.get(1)? })).map_err(Error::storage)
    }

    pub(super) fn set_ownership(&mut self, owner_id: Option<String>, allowed: bool) -> Result<()> {
        if allowed || owner_id != self.ownership()?.owner_id {
            if let Some(id) = &owner_id {
                crate::model::uuid(id)?;
                let member = members::find(&self.store.db, &self.team()?, id)?.ok_or_else(input)?;
                if member.node_id != self.identity.id
                    || member.profile.kind != members::MemberKind::Human
                    || !member.profile.enabled
                {
                    return Err(denied());
                }
            } else if allowed {
                return Err(input());
            }
        }
        self.store.db.execute("UPDATE node_ownership SET owner_id=?1, relationship_management_allowed=?2 WHERE singleton=1", params![owner_id, allowed]).map_err(Error::storage)?;
        Ok(())
    }
}
