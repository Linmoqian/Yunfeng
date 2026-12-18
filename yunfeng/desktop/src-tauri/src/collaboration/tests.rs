//! 桌面协作的授权与背压边界；领域回归在独立 crate 维护。
//! Created on 2026-11-30
//! @author: https://github.com/Linmoqian
use super::{backend::Backend, Input, Runtime};
use serde_json::{json, Value};
use std::{
    path::{Path, PathBuf},
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};
use yunfeng_team::node::{client, serve};

struct TestNode {
    address: String,
    directory: PathBuf,
    token: String,
    worker: Option<JoinHandle<super::model::Result<()>>>,
}

impl TestNode {
    fn start(directory: PathBuf, name: &'static str) -> Self {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let socket = listener.local_addr().unwrap();
        drop(listener);
        let node_dir = directory.clone();
        let worker = thread::spawn(move || serve(&node_dir, name, socket));
        let deadline = Instant::now() + Duration::from_secs(5);
        let token = loop {
            if let Ok(token) = std::fs::read_to_string(directory.join("control.token")) {
                if token.len() == 64 {
                    break token;
                }
            }
            assert!(Instant::now() < deadline, "节点未启动");
            thread::sleep(Duration::from_millis(10));
        };
        Self {
            address: format!("http://{socket}"),
            directory,
            token,
            worker: Some(worker),
        }
    }

    fn connect(&self, backend: &mut Backend, path: &Path) -> Value {
        self.apply(
            backend,
            path,
            json!({"action":"nodeConnect","address":self.address,"directory":self.directory}),
        )
        .unwrap()
    }

    fn apply(
        &self,
        backend: &mut Backend,
        path: &Path,
        input: Value,
    ) -> super::model::Result<Value> {
        backend.apply(serde_json::from_value::<Input>(input).unwrap(), path)
    }
}

impl Drop for TestNode {
    fn drop(&mut self) {
        if client::request(&self.address, &self.token, &json!({"action":"shutdown"})).is_ok() {
            if let Some(worker) = self.worker.take() {
                let _ = worker.join();
            }
        }
    }
}
#[test]
fn admission_is_bounded_and_recovers_after_drop() {
    let runtime = Runtime::new("unused.sqlite3".into());
    let permit = runtime.admit().unwrap();
    assert!(matches!(runtime.admit(), Err(error) if error.code == "COLLAB_BUSY"));
    drop(permit);
    assert!(runtime.admit().is_ok());
}
#[test]
fn only_main_window_is_authorized() {
    assert!(super::authorize("main").is_ok());
    assert_eq!(
        super::authorize("secondary").unwrap_err().code,
        "COLLAB_FORBIDDEN"
    );
}

#[test]
fn desktop_binding_restores_routes_and_disconnects_without_copying_data() {
    let root = tempfile::tempdir().unwrap();
    let node = TestNode::start(root.path().join("node"), "测试节点");
    client::request(
        &node.address,
        &node.token,
        &json!({"action":"create","name":"节点团队"}),
    )
    .unwrap();
    let path = root.path().join("desktop/store.sqlite3");
    let apply = |backend: &mut Backend, value: Value| node.apply(backend, &path, value);
    let mut backend = Backend::default();
    let local = apply(
        &mut backend,
        json!({"action":"create","name":"原有本地团队","owner":"工程师"}),
    )
    .unwrap();
    let connected = node.connect(&mut backend, &path);
    assert_eq!(connected["team"]["name"], "节点团队");
    assert!(connected.get("connection").is_some());
    assert!(!connected.to_string().contains(&node.token));
    assert!(apply(&mut backend, json!({"action":"leave"})).is_err());
    drop(backend);
    let mut restored = Backend::default();
    assert_eq!(
        apply(&mut restored, json!({"action":"nodeRefresh"})).unwrap()["connection"],
        connected["connection"]
    );
    apply(
        &mut restored,
        json!({"action":"board","announcement":"节点公告","links":[]}),
    )
    .unwrap();
    assert_eq!(
        client::request(&node.address, &node.token, &json!({"action":"snapshot"})).unwrap()
            ["snapshot"]["board"],
        "节点公告"
    );
    let disconnected = apply(&mut restored, json!({"action":"nodeDisconnect"})).unwrap();
    assert_eq!(disconnected, local);
    assert!(!path.with_file_name("node-connection.json").exists());
    assert!(client::request(
        &node.address,
        &"0".repeat(64),
        &json!({"action":"snapshot"})
    )
    .is_err_and(|e| e.code == "NODE_FORBIDDEN"));
    assert!(serde_json::from_value::<Input>(
        json!({"action":"nodeConnect","address":node.address,"token":"forbidden"})
    )
    .is_err());
}

#[test]
fn desktop_invite_and_join_return_distinct_results() {
    let root = tempfile::tempdir().unwrap();
    let host = TestNode::start(root.path().join("host"), "建队节点");
    let guest = TestNode::start(root.path().join("guest"), "受邀节点");
    let host_path = root.path().join("desktop-host/store.sqlite3");
    let guest_path = root.path().join("desktop-guest/store.sqlite3");
    let mut host_backend = Backend::default();
    let mut guest_backend = Backend::default();
    assert_eq!(
        host.apply(
            &mut host_backend,
            &host_path,
            json!({"action":"nodeInvite"})
        )
        .unwrap_err()
        .code,
        "COLLAB_NO_NODE"
    );
    host.connect(&mut host_backend, &host_path);
    let created = host
        .apply(
            &mut host_backend,
            &host_path,
            json!({"action":"create","name":"协作团队","owner":"桌面显示名"}),
        )
        .unwrap();
    let invitation = host
        .apply(
            &mut host_backend,
            &host_path,
            json!({"action":"nodeInvite"}),
        )
        .unwrap();
    assert_eq!(invitation["team"], created["team"]["id"]);
    assert_eq!(invitation["address"], host.address);
    assert!(guest.connect(&mut guest_backend, &guest_path)["team"].is_null());
    let joined = guest
        .apply(
            &mut guest_backend,
            &guest_path,
            json!({"action":"nodeJoin","invitation":invitation}),
        )
        .unwrap();
    assert_eq!(joined["team"]["id"], created["team"]["id"]);
    let output = joined.to_string();
    assert!(!output.contains(invitation["ticket"].as_str().unwrap()));
    assert!(!output.contains(&host.token));
    assert!(!output.contains(&guest.token));
}
