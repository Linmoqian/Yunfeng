//! 节点核心边界：整批回滚、确定性收敛及控制/对等权限隔离。
//! Created on 2026-10-17
//! @author: https://github.com/Linmoqian
use super::*;
fn node(directory: &Path) -> Node {
    Node::open(
        &directory.join("store.sqlite3"),
        "节点",
        "http://127.0.0.1:19001",
    )
    .unwrap()
}
fn command(node: &mut Node, value: Value) -> Value {
    node.handle("/v1/local", &node.control.clone(), value)
        .unwrap()
}
#[test]
fn automatic_grouping_requires_consent_and_preserves_manual_independence() {
    let dir = tempfile::tempdir().unwrap();
    let mut node = node(dir.path());
    command(&mut node, json!({"action":"create","name":"自动组织"}));
    let mut profile = node.store.snapshot().unwrap().participants[0]
        .profile
        .clone();
    profile.kind = crate::members::MemberKind::Human;
    let owner = uuid::Uuid::new_v4().to_string();
    command(
        &mut node,
        json!({"action":"member","member":{"id":owner,"profile":profile}}),
    );
    profile.kind = crate::members::MemberKind::Agent;
    let agent = uuid::Uuid::new_v4().to_string();
    command(
        &mut node,
        json!({"action":"member","member":{"id":agent,"profile":profile}}),
    );
    assert!(node
        .handle(
            "/v1/local",
            &node.control.clone(),
            json!({"action":"autoGroup"})
        )
        .is_err());
    command(
        &mut node,
        json!({"action":"ownership","ownerId":owner,"relationshipManagementAllowed":true}),
    );
    let grouped = command(&mut node, json!({"action":"autoGroup"}));
    assert_eq!(grouped["snapshot"]["relations"][0]["parentId"], owner);
    command(
        &mut node,
        json!({"action":"relation","relation":{"memberId":agent,"parentId":null}}),
    );
    let grouped = command(&mut node, json!({"action":"autoGroup"}));
    assert!(grouped["snapshot"]["relations"][0]["parentId"].is_null());
    let mut owner_profile = node
        .store
        .snapshot()
        .unwrap()
        .participants
        .into_iter()
        .find(|m| m.id == owner)
        .unwrap()
        .profile;
    owner_profile.enabled = false;
    command(
        &mut node,
        json!({"action":"member","member":{"id":owner,"profile":owner_profile}}),
    );
    command(
        &mut node,
        json!({"action":"ownership","ownerId":owner,"relationshipManagementAllowed":false}),
    );
    assert!(node
        .handle(
            "/v1/local",
            &node.control.clone(),
            json!({"action":"autoGroup"})
        )
        .is_err());
}
#[test]
fn ownership_is_local_validated_and_persistent() {
    let dir = tempfile::tempdir().unwrap();
    let mut node = node(dir.path());
    let initial = command(&mut node, json!({"action":"create","name":"团队"}));
    assert_eq!(initial["ownership"]["relationshipManagementAllowed"], false);
    let mut profile = node.store.snapshot().unwrap().participants[0]
        .profile
        .clone();
    profile.kind = crate::members::MemberKind::Human;
    let owner = uuid::Uuid::new_v4().to_string();
    command(
        &mut node,
        json!({"action":"member","member":{"id":owner,"profile":profile}}),
    );
    let state = command(
        &mut node,
        json!({"action":"ownership","ownerId":owner,"relationshipManagementAllowed":true}),
    );
    assert_eq!(state["ownership"]["ownerId"], owner);
    assert_eq!(state["ownership"]["relationshipManagementAllowed"], true);
    let bad = node.handle(
        "/v1/local",
        &node.control.clone(),
        json!({"action":"ownership","ownerId":null,"relationshipManagementAllowed":true}),
    );
    assert!(bad.is_err());
    assert!(node
        .handle(
            "/v1/local",
            "invalid",
            json!({"action":"ownership","ownerId":null,"relationshipManagementAllowed":false})
        )
        .is_err());
    drop(node);
    let mut reopened = Node::open(
        &dir.path().join("store.sqlite3"),
        "节点",
        "http://127.0.0.1:19001",
    )
    .unwrap();
    let state = command(&mut reopened, json!({"action":"snapshot"}));
    assert_eq!(state["ownership"]["ownerId"], owner);
    assert_eq!(state["ownership"]["relationshipManagementAllowed"], true);
    let state = command(
        &mut reopened,
        json!({"action":"ownership","ownerId":owner,"relationshipManagementAllowed":false}),
    );
    assert_eq!(state["ownership"]["relationshipManagementAllowed"], false);
}
#[test]
fn rejected_batch_rolls_back_business_views_and_log() {
    let dir = tempfile::tempdir().unwrap();
    let mut node = node(dir.path());
    command(&mut node, json!({"action":"create","name":"团队"}));
    let team = node.team().unwrap();
    let mut events = vec![Event {
        id: uuid::Uuid::new_v4().to_string(),
        origin: node.identity.id.clone(),
        clock: 2,
        team: team.clone(),
        change: Mutation::Message {
            member_id: None,
            name: "节点".into(),
            text: "不能部分提交".into(),
            time: 1,
        },
    }];
    events.push(Event {
        id: uuid::Uuid::new_v4().to_string(),
        origin: node.identity.id.clone(),
        clock: 3,
        team: team.clone(),
        change: Mutation::File {
            member_id: None,
            name: "file".into(),
            data: "eA==".into(),
            sha256: "forged".into(),
            size: 1,
        },
    });
    assert!(log::merge(&mut node.store, &team, &events).is_err());
    assert!(node.store.snapshot().unwrap().messages.is_empty());
    assert_eq!(log::events(&node.store, &team).unwrap().len(), 2);
    events.truncate(1);
    log::merge(&mut node.store, &team, &events).unwrap();
    log::merge(&mut node.store, &team, &events).unwrap();
    assert_eq!(node.store.snapshot().unwrap().messages.len(), 1);
    events[0].clock += 1;
    assert_eq!(
        log::merge(&mut node.store, &team, &events)
            .unwrap_err()
            .code,
        "NODE_CONFLICT"
    );
    let mut foreign = events[0].clone();
    foreign.team = uuid::Uuid::new_v4().to_string();
    assert!(log::merge(&mut node.store, &team, &[foreign]).is_err());
}
#[test]
fn board_converges_by_logical_order_and_control_is_not_a_peer_capability() {
    let dir = tempfile::tempdir().unwrap();
    let mut node = node(dir.path());
    command(&mut node, json!({"action":"create","name":"团队"}));
    let team = node.team().unwrap();
    let mut a = Event {
        id: uuid::Uuid::new_v4().to_string(),
        origin: node.identity.id.clone(),
        clock: 10,
        team: team.clone(),
        change: Mutation::Board {
            announcement: "新公告".into(),
            links: vec![],
        },
    };
    log::merge(&mut node.store, &team, &[a.clone()]).unwrap();
    a.id = uuid::Uuid::new_v4().to_string();
    a.clock = 2;
    a.change = Mutation::Board {
        announcement: "迟到旧公告".into(),
        links: vec![],
    };
    log::merge(&mut node.store, &team, &[a]).unwrap();
    assert_eq!(node.store.snapshot().unwrap().board, "新公告");
    let invitation = command(&mut node, json!({"action":"invite"}));
    assert_eq!(
        node.handle(
            "/v1/local",
            invitation["ticket"].as_str().unwrap(),
            json!({"action":"snapshot"})
        )
        .unwrap_err()
        .code,
        "NODE_FORBIDDEN"
    );
    assert!(node
        .handle(
            "/v1/exchange",
            &node.control.clone(),
            json!({"from":node.identity.id,"team":team,"events":[]})
        )
        .is_err());
    for address in [
        "http://0.0.0.0:9000",
        "http://example.com",
        "https://127.0.0.1",
        "http://127.0.0.1:9000?token=secret",
    ] {
        assert!(types::address(address).is_err());
    }
    drop(node);
    let reopened = Node::open(
        &dir.path().join("store.sqlite3"),
        "节点",
        "http://127.0.0.1:19001",
    )
    .unwrap();
    assert_eq!(reopened.store.snapshot().unwrap().board, "新公告");
}

#[test]
fn organization_merge_resolves_concurrent_cycles_and_rejects_foreign_authority_atomically() {
    let dir = tempfile::tempdir().unwrap();
    let mut node = node(dir.path());
    command(&mut node, json!({"action":"create","name":"组织"}));
    let team = node.team().unwrap();
    let mut card = node.store.snapshot().unwrap().participants[0].clone();
    let mut ids = vec![];
    for _ in 0..2 {
        card.id = uuid::Uuid::new_v4().to_string();
        ids.push(card.id.clone());
        log::publish(
            &mut node.store,
            &node.identity.id,
            &team,
            uuid::Uuid::new_v4().to_string(),
            Mutation::Member {
                member: card.clone(),
            },
        )
        .unwrap();
    }
    let event = |clock, child: &str, parent: &str| Event {
        id: uuid::Uuid::new_v4().to_string(),
        origin: node.identity.id.clone(),
        team: team.clone(),
        clock,
        change: Mutation::Relation {
            relation: crate::relations::Relation {
                member_id: child.into(),
                parent_id: Some(parent.into()),
            },
        },
    };
    let a = event(20, &ids[0], &ids[1]);
    let b = event(21, &ids[1], &ids[0]);
    log::merge(&mut node.store, &team, &[b.clone(), a.clone()]).unwrap();
    let expected = node.store.snapshot().unwrap().relations;
    assert_eq!(expected.len(), 1);
    assert_eq!(expected[0].member_id, ids[1]);
    log::merge(&mut node.store, &team, &[a.clone(), b]).unwrap();
    assert_eq!(node.store.snapshot().unwrap().relations, expected);
    let count = log::events(&node.store, &team).unwrap().len();
    let mut forged = a;
    forged.id = uuid::Uuid::new_v4().to_string();
    forged.origin = uuid::Uuid::new_v4().to_string();
    forged.clock = 22;
    assert_eq!(
        log::merge(&mut node.store, &team, &[forged])
            .unwrap_err()
            .code,
        "NODE_FORBIDDEN"
    );
    assert_eq!(log::events(&node.store, &team).unwrap().len(), count);
    assert_eq!(node.store.snapshot().unwrap().relations, expected);
}

#[test]
fn presence_batch_validates_host_and_limits_before_committing_any_events() {
    let dir = tempfile::tempdir().unwrap();
    let mut node = node(dir.path());
    command(&mut node, json!({"action":"create","name":"心跳隔离"}));
    let team = node.team().unwrap();
    let member = node.identity.id.clone();
    let heartbeat = crate::presence::Heartbeat {
        member_id: member.clone(),
        origin: uuid::Uuid::new_v4().to_string(),
        revision: 1,
        status: crate::presence::Activity::Working,
        remaining_ms: 90_000,
    };
    let event = Event {
        id: uuid::Uuid::new_v4().to_string(),
        origin: member.clone(),
        clock: 10,
        team: team.clone(),
        change: Mutation::Message {
            member_id: None,
            name: "节点".into(),
            text: "整批失败不可写入".into(),
            time: 1,
        },
    };
    let mut batch = Exchange {
        from: member.clone(),
        team: team.clone(),
        events: vec![event],
        presence: vec![heartbeat],
    };
    assert_eq!(
        presence::merge(&mut node.store, &member, &batch, std::time::Duration::ZERO)
            .unwrap_err()
            .code,
        "NODE_FORBIDDEN"
    );
    assert!(node.store.snapshot().unwrap().messages.is_empty());
    batch.presence[0].origin = member.clone();
    batch.presence[0].remaining_ms = 90_001;
    assert!(presence::merge(&mut node.store, &member, &batch, std::time::Duration::ZERO).is_err());
    batch.presence[0].remaining_ms = 90_000;
    batch.presence.push(batch.presence[0].clone());
    assert!(presence::merge(&mut node.store, &member, &batch, std::time::Duration::ZERO).is_err());
    batch.presence.truncate(1);
    batch.presence = vec![batch.presence[0].clone(); 129];
    assert!(presence::merge(&mut node.store, &member, &batch, std::time::Duration::ZERO).is_err());
    assert!(node.store.snapshot().unwrap().messages.is_empty());
}

#[test]
fn control_presence_targets_only_host_member_without_growing_events() {
    let dir = tempfile::tempdir().unwrap();
    let mut node = node(dir.path());
    command(&mut node, json!({"action":"create","name":"桌面状态"}));
    let team = node.team().unwrap();
    let count = log::events(&node.store, &team).unwrap().len();
    let view = command(&mut node, json!({"action":"presence","status":"working"}));
    assert_eq!(view["snapshot"]["presence"][0]["status"], "working");
    assert_eq!(
        view["snapshot"]["presence"][0]["memberId"],
        node.identity.id
    );
    assert_eq!(log::events(&node.store, &team).unwrap().len(), count);
    assert!(node
        .handle(
            "/v1/local",
            &node.control.clone(),
            json!({"action":"presence","status":"online","memberId":uuid::Uuid::new_v4().to_string()})
        )
        .is_err());
}
