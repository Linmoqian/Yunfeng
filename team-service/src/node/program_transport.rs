//! 定向请求与回执只留在已配对端点的有界内存队列，不进入团队事件同步。
//! Created on 2026-12-15
//! @author: https://github.com/Linmoqian
use super::*;
use crate::members::{self, MemberKind};
use std::collections::VecDeque;

#[derive(Default)]
pub(super) struct Inbox(VecDeque<Item>);
struct Item {
    created: Instant,
    key: String,
    peer: String,
    generation: String,
    caller: String,
    program: String,
    request: Option<Value>,
    result: Option<Value>,
}

fn field<'a>(value: &'a Value, key: &str) -> Result<&'a str> {
    let text = value[key].as_str().ok_or_else(input)?;
    crate::model::uuid(text)?;
    Ok(text)
}

impl Node {
    fn inbox(&mut self) -> Result<&mut VecDeque<Item>> {
        let inbox = &mut self.network.as_mut().ok_or_else(denied)?.deliveries.0;
        inbox.retain(|item| item.created.elapsed() < Duration::from_secs(20));
        Ok(inbox)
    }

    fn endpoints(
        &self,
        caller: &str,
        origin: &str,
        program: &str,
        destination: &str,
    ) -> Result<()> {
        let team = self.team()?;
        let active = |id: &str, node: &str| {
            members::find(&self.store.db, &team, id)?
                .filter(|m| m.node_id == node && m.profile.enabled)
                .ok_or_else(denied)
        };
        if !matches!(
            active(caller, origin)?.profile.kind,
            MemberKind::Human | MemberKind::Agent
        ) || active(program, destination)?.profile.kind != MemberKind::Program
        {
            return Err(denied());
        }
        Ok(())
    }

    pub(super) fn program_transport(&mut self, value: Value) -> Result<Value> {
        let method = value["method"].as_str().ok_or_else(input)?;
        match method {
            "take" => {
                let Some(slot) = self.inbox()?.iter_mut().find(|r| r.request.is_some()) else {
                    return Ok(json!({"pending":false}));
                };
                return Ok(
                    json!({"pending":true,"key":slot.key,"nodeId":slot.peer,"generation":slot.generation,
                    "memberId":slot.caller,"program":slot.program,"request":slot.request.take()}),
                );
            }
            "reply" => {
                let key = field(&value, "key")?;
                let result = &value["result"];
                if !result.is_object() || result.to_string().len() > 131072 {
                    return Err(input());
                }
                let row = self
                    .inbox()?
                    .iter_mut()
                    .find(|r| r.key == key && r.request.is_none() && r.result.is_none())
                    .ok_or_else(denied)?;
                row.result = Some(result.clone());
                return Ok(json!({"stored":true}));
            }
            "send" | "poll" | "agentSend" | "agentPoll" => {}
            _ => return Err(input()),
        }
        let peer_id = field(&value, "peer")?;
        let program = field(&value, "program")?;
        let owner = self.ownership()?.owner_id.ok_or_else(denied)?;
        let agent_call = matches!(method, "agentSend" | "agentPoll");
        let (method, caller) = if agent_call {
            let agent = field(&value, "agent")?;
            let actor = members::find(&self.store.db, &self.team()?, agent)?.ok_or_else(denied)?;
            if actor.profile.kind != MemberKind::Agent || actor.node_id != self.identity.id {
                return Err(denied());
            }
            let method = if method == "agentSend" {
                "send"
            } else {
                "poll"
            };
            (method, agent.to_string())
        } else {
            (method, owner)
        };
        self.endpoints(&caller, &self.identity.id, program, peer_id)?;
        let peer = self
            .trusted()?
            .into_iter()
            .find(|p| p.id == peer_id && !p.generation.is_empty())
            .ok_or_else(denied)?;
        if agent_call && field(&value, "generation")? != peer.generation {
            return Err(denied());
        }
        let mut body = json!({"op":"program","v":1,"method":method,"id":self.identity.id,
            "caller":caller,"program":program,"team":self.team()?,"target":peer.id,"generation":peer.generation});
        if method == "send" {
            body["request"] = value["request"].clone();
        } else {
            body["key"] = json!(field(&value, "key")?);
        }
        if body.to_string().len() > 131072 {
            return Err(input());
        }
        let (_, reply) = self.call_secure(&peer.address, Some(peer.fingerprint.clone()), &body)?;
        if reply["generation"] != peer.generation
            || reply["target"] != self.identity.id
            || reply["program"] != program
            || !self.trusted()?.iter().any(|p| {
                p.id == peer.id
                    && p.generation == peer.generation
                    && p.fingerprint == peer.fingerprint
            })
        {
            return Err(denied());
        }
        Ok(reply["response"].clone())
    }

    pub(super) fn receive_program(&mut self, peer: &Trusted, body: &Value) -> Result<Value> {
        if body["v"] != 1
            || body["target"] != self.identity.id
            || body["team"] != self.team()?
            || peer.generation.is_empty()
            || body["generation"] != peer.generation
            || body.to_string().len() > 131072
        {
            return Err(denied());
        }
        let caller = field(body, "caller")?;
        let program = field(body, "program")?;
        self.endpoints(caller, &peer.id, program, &self.identity.id)?;
        let queue = self.inbox()?;
        let response = match body["method"].as_str() {
            Some("send") => {
                let request = &body["request"];
                if !request.is_object()
                    || queue.len() >= 64
                    || queue.iter().filter(|r| r.peer == peer.id).count() >= 24
                {
                    return Err(denied());
                }
                let key = uuid::Uuid::new_v4().to_string();
                queue.push_back(Item {
                    created: Instant::now(),
                    key: key.clone(),
                    peer: peer.id.clone(),
                    generation: peer.generation.clone(),
                    caller: caller.into(),
                    program: program.into(),
                    request: Some(request.clone()),
                    result: None,
                });
                json!({"key":key,"pending":true})
            }
            Some("poll") => {
                let key = field(body, "key")?;
                let index = queue
                    .iter()
                    .position(|r| {
                        r.key == key
                            && r.peer == peer.id
                            && r.generation == peer.generation
                            && r.program == program
                            && r.caller == caller
                    })
                    .ok_or_else(denied)?;
                if queue[index].result.is_some() {
                    let slot = queue.remove(index).ok_or_else(denied)?;
                    json!({"key":key,"pending":false,"result":slot.result})
                } else {
                    json!({"key":key,"pending":true})
                }
            }
            _ => return Err(input()),
        };
        Ok(
            json!({"generation":peer.generation,"target":peer.id,"program":program,"response":response}),
        )
    }
}
