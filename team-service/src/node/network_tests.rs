//! 使用真实 TLS 多节点验证发现、双侧确认、持久身份、授权与远程关系。
//! Created on 2026-12-17
//! @author: https://github.com/Linmoqian
use super::*;
struct Running {
    address: String,
    token: String,
    secure: String,
    id: String,
    worker: Option<thread::JoinHandle<Result<()>>>,
}
impl Running {
    fn start(path: &std::path::Path) -> Self {
        let listener = super::super::http::listener("127.0.0.1:0".parse().unwrap()).unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let mut node = Node::open(path, "电脑", &address).unwrap();
        node.start_network().unwrap();
        let secure = node.network.as_ref().unwrap().address.clone();
        let token = node.control.clone();
        let id = node.identity.id.clone();
        let worker = Some(thread::spawn(move || {
            super::super::runtime::run(&mut node, listener)
        }));
        Self {
            address,
            token,
            secure,
            id,
            worker,
        }
    }
    fn request(&self, value: Value) -> Result<Value> {
        super::super::client::request(&self.address, &self.token, &value)
    }
    fn view(&self) -> Value {
        self.request(json!({"action":"snapshot"})).unwrap()
    }
    fn wait(&self, predicate: impl Fn(&Value) -> bool) -> Value {
        let end = Instant::now() + Duration::from_secs(25);
        loop {
            let view = self.view();
            if predicate(&view) {
                return view;
            }
            assert!(Instant::now() < end, "condition timeout: {view}");
            thread::sleep(Duration::from_millis(100));
        }
    }
}
impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.request(json!({"action":"shutdown"}));
        if let Some(w) = self.worker.take() {
            let _ = w.join();
        }
    }
}
fn member(node: &Running, id: &str, kind: &str) {
    node.request(json!({"action":"member","member":{"id":id,"profile":{"name":kind,"kind":kind,"access":"editor","summary":"研究","enabled":true,"robotControl":false,"assistant":null,"robot":null}}})).unwrap();
}
#[test]
fn tls_pair_authorize_drag_revoke_and_restart() {
    let dir = tempfile::tempdir().unwrap();
    let a = Running::start(&dir.path().join("a.sqlite"));
    let b = Running::start(&dir.path().join("b.sqlite"));
    a.wait(|v| {
        v["network"]["candidates"]
            .as_array()
            .unwrap()
            .iter()
            .any(|p| p["id"] == b.id)
    });
    a.request(json!({"action":"create","name":"团队"})).unwrap();
    let pa = a
        .request(json!({"action":"network","operation":"pair","address":b.secure}))
        .unwrap();
    let pair = &pa["network"]["pairings"][0];
    let id = pair["id"].clone();
    let code = pair["code"].clone();
    assert_eq!(code, b.view()["network"]["pairings"][0]["code"]);
    assert!(a
        .request(json!({"action":"network","operation":"confirm","id":id,"code":"000"}))
        .is_err());
    a.request(json!({"action":"network","operation":"confirm","id":id,"code":code}))
        .unwrap();
    thread::sleep(Duration::from_millis(600));
    assert!(b.view()["network"]["trusted"]
        .as_array()
        .unwrap()
        .is_empty());
    b.request(json!({"action":"network","operation":"confirm","id":id,"code":code}))
        .unwrap();
    a.wait(|v| v["network"]["trusted"].as_array().unwrap().len() == 1);
    b.wait(|v| v["snapshot"]["team"].is_object());
    for status in ["working", "offline"] {
        b.request(json!({"action":"presence","status":status}))
            .unwrap();
        a.wait(|v| {
            v["snapshot"]["presence"]
                .as_array()
                .unwrap()
                .iter()
                .any(|p| p["memberId"] == b.id && p["status"] == status)
        });
    }

    let owner = uuid::Uuid::new_v4().to_string();
    let agent = uuid::Uuid::new_v4().to_string();
    member(&b, &owner, "human");
    member(&b, &agent, "agent");
    a.wait(|v| {
        v["snapshot"]["participants"]
            .as_array()
            .unwrap()
            .iter()
            .any(|m| m["id"] == agent)
    });
    let relation = json!({"action":"relation","relation":{"memberId":agent,"parentId":a.id}});
    assert!(a.request(relation.clone()).is_err());
    b.request(json!({"action":"ownership","ownerId":owner,"relationshipManagementAllowed":true}))
        .unwrap();
    b.wait(|v| {
        v["snapshot"]["relations"]
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["memberId"] == agent)
    });
    a.request(relation.clone()).unwrap();
    b.wait(|v| {
        v["snapshot"]["relations"]
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["memberId"] == agent && r["parentId"] == a.id)
    });
    b.request(json!({"action":"ownership","ownerId":owner,"relationshipManagementAllowed":false}))
        .unwrap();
    assert!(a
        .request(json!({"action":"relation","relation":{"memberId":agent,"parentId":null}}))
        .is_err());
    b.request(json!({"action":"network","operation":"revoke","id":a.id}))
        .unwrap();
    thread::sleep(Duration::from_secs(3));
    assert!(b.view()["network"]["trusted"]
        .as_array()
        .unwrap()
        .is_empty());
    let bid = b.id.clone();
    drop(b);
    let b = Running::start(&dir.path().join("b.sqlite"));
    assert_eq!(b.id, bid);
    assert_eq!(b.view()["ownership"]["ownerId"], owner);
    assert_eq!(
        b.view()["ownership"]["relationshipManagementAllowed"],
        false
    );
    assert!(b.view()["network"]["trusted"]
        .as_array()
        .unwrap()
        .is_empty());
}
#[test]
fn revoked_generation_and_foreign_origin_cannot_import() {
    let dir = tempfile::tempdir().unwrap();
    let mut node = Node::open(
        &dir.path().join("a.sqlite"),
        "电脑",
        "http://127.0.0.1:19991",
    )
    .unwrap();
    node.start_network().unwrap();
    let peer = Trusted {
        id: uuid::Uuid::new_v4().to_string(),
        name: "peer".into(),
        address: "https://127.0.0.1:19992".into(),
        fingerprint: token(),
        generation: token(),
        allowed: false,
    };
    node.remember_trust(&peer).unwrap();
    let body = json!({"id":peer.id,"team":null,"events":[],"allowed":true});
    node.import_secure(&peer, &body, Duration::ZERO).unwrap();
    node.store.db.execute("DELETE FROM node_trust", []).unwrap();
    assert!(node.import_secure(&peer, &body, Duration::ZERO).is_err());
    assert!(node.trusted().unwrap().is_empty());
    let mut fresh = peer.clone();
    fresh.generation = token();
    node.remember_trust(&fresh).unwrap();
    assert!(node.import_secure(&peer, &body, Duration::ZERO).is_err());
    let original_team = node.store.snapshot().unwrap().team.map(|t| t.id);
    let team = uuid::Uuid::new_v4().to_string();
    let forged = json!({"id":fresh.id,"team":team,"events":[{"id":team,"origin":node.identity.id,"clock":1,"team":team,"change":{"kind":"team","name":"伪造","owner":"伪造"}}]});
    assert!(node.import_secure(&fresh, &forged, Duration::ZERO).is_err());
    assert_eq!(
        node.store.snapshot().unwrap().team.map(|t| t.id),
        original_team
    );
}

fn pair_nodes(a: &Running, b: &Running) {
    let state = a
        .request(json!({"action":"network","operation":"pair","address":b.secure}))
        .unwrap();
    let pairing = state["network"]["pairings"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["peer"]["id"] == b.id)
        .unwrap();
    for node in [a, b] {
        node.request(json!({"action":"network","operation":"confirm","id":pairing["id"],"code":pairing["code"]})).unwrap();
    }
    a.wait(|v| {
        v["network"]["trusted"]
            .as_array()
            .unwrap()
            .iter()
            .any(|p| p["id"] == b.id)
    });
    b.wait(|v| {
        v["network"]["trusted"]
            .as_array()
            .unwrap()
            .iter()
            .any(|p| p["id"] == a.id)
    });
}

fn sees_member(view: &Value, id: &str) -> bool {
    view["snapshot"]["participants"]
        .as_array()
        .unwrap()
        .iter()
        .any(|entry| entry["id"] == id)
}

#[test]
fn unknown_remote_parent_is_rejected_before_the_host_changes_the_relation() {
    let dir = tempfile::tempdir().unwrap();
    let host = Running::start(&dir.path().join("host"));
    let caller = Running::start(&dir.path().join("caller"));
    let parent = Running::start(&dir.path().join("parent"));
    host.request(json!({"action":"create","name":"直属关系"}))
        .unwrap();
    pair_nodes(&host, &caller);
    pair_nodes(&host, &parent);
    host.wait(|v| sees_member(v, &caller.id) && sees_member(v, &parent.id));
    let owner = uuid::Uuid::new_v4().to_string();
    let agent = uuid::Uuid::new_v4().to_string();
    member(&host, &owner, "human");
    member(&host, &agent, "agent");
    host.request(
        json!({"action":"ownership","ownerId":owner,"relationshipManagementAllowed":true}),
    )
    .unwrap();
    let before = host.wait(|v| v["relationSources"][&agent] == "automatic");
    // 调用方只和宿主配对，无法通过宿主间接获得第三台电脑的身份。
    let local = caller.wait(|v| sees_member(v, &agent));
    assert!(!sees_member(&local, &parent.id));
    let rejected = caller
        .request(json!({"action":"relation","relation":{"memberId":agent,"parentId":parent.id}}))
        .unwrap_err();
    assert_eq!(rejected.code, "COLLAB_INPUT");
    let after = host.view();
    assert_eq!(
        after["snapshot"]["relations"],
        before["snapshot"]["relations"]
    );
    assert_eq!(after["relationSources"][&agent], "automatic");
}

#[test]
fn three_computers_verify_root_and_cross_host_parent() {
    let dir = tempfile::tempdir().unwrap();
    let a = Running::start(&dir.path().join("a"));
    let b = Running::start(&dir.path().join("b"));
    let c = Running::start(&dir.path().join("c"));
    a.request(json!({"action":"create","name":"三电脑"}))
        .unwrap();
    pair_nodes(&a, &b);
    b.wait(|v| v["snapshot"]["team"].is_object());
    pair_nodes(&b, &c);
    let unverified = c.wait(|v| v["network"]["error"] == "请先与团队创建电脑配对，以验证团队来源");
    assert!(unverified["snapshot"]["team"].is_null());
    pair_nodes(&a, &c);
    c.wait(|v| v["snapshot"]["team"].is_object());
    let owner = uuid::Uuid::new_v4().to_string();
    let agent = uuid::Uuid::new_v4().to_string();
    member(&b, &owner, "human");
    member(&b, &agent, "agent");
    b.request(json!({"action":"ownership","ownerId":owner,"relationshipManagementAllowed":true}))
        .unwrap();
    b.wait(|v| sees_member(v, &c.id));
    a.wait(|v| sees_member(v, &agent) && sees_member(v, &c.id));
    a.request(json!({"action":"relation","relation":{"memberId":agent,"parentId":c.id}}))
        .unwrap();
    for node in [&a, &b, &c] {
        node.wait(|v| {
            v["snapshot"]["relations"]
                .as_array()
                .unwrap()
                .iter()
                .any(|r| r["memberId"] == agent && r["parentId"] == c.id)
        });
    }
}
#[test]
fn commitments_and_expired_sessions_cannot_be_confirmed() {
    let dir = tempfile::tempdir().unwrap();
    let mut node = Node::open(&dir.path().join("a"), "电脑", "http://127.0.0.1:19993").unwrap();
    node.start_network().unwrap();
    let id = uuid::Uuid::new_v4().to_string();
    let fp = token();
    let nonce = token();
    let commitment = tls::fingerprint(format!("{id}|{fp}|{nonce}").as_bytes());
    let remote = "127.0.0.1".parse().unwrap();
    let reply = node
        .secure_handle(
            &fp,
            remote,
            json!({"op":"pair","id":id,"name":"测试","commitment":commitment,"port":19994}),
        )
        .unwrap();
    let session = reply["session"].as_str().unwrap();
    assert!(node
        .secure_handle(
            &fp,
            remote,
            json!({"op":"reveal","id":id,"session":session,"nonce":token()})
        )
        .is_err());
    node.secure_handle(
        &fp,
        remote,
        json!({"op":"reveal","id":id,"session":session,"nonce":nonce}),
    )
    .unwrap();
    assert!(node
        .secure_handle(
            &token(),
            remote,
            json!({"op":"confirm","id":id,"session":session,"confirmed":true})
        )
        .is_err());
    node.network
        .as_mut()
        .unwrap()
        .pairs
        .get_mut(session)
        .unwrap()
        .expires = 0;
    assert!(node
        .secure_handle(
            &fp,
            remote,
            json!({"op":"confirm","id":id,"session":session,"confirmed":true})
        )
        .is_err());
    assert!(node.trusted().unwrap().is_empty());
}
