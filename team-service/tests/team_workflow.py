#!/usr/bin/env python3
# 使用真实隔离节点模拟团队协作与运行时样本包传输。
# Created on 2026-11-30
# @author: https://github.com/Linmoqian
import argparse
import base64
import contextlib
import hashlib
import io
import json
import os
import pathlib
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
import uuid
import zipfile


OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))
MEMBER_SPECS = (
    ("human", "工程师"),
    ("agent", "研究 Agent"),
    ("program", "实验电脑"),
    ("robot", "机械臂"),
)


def require(condition, message):
    if not condition:
        raise AssertionError(message)


def wait_for(check, message):
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        if value := check():
            return value
        time.sleep(0.1)
    raise AssertionError(message)


def default_binary():
    suffix = ".exe" if os.name == "nt" else ""
    root = pathlib.Path(__file__).resolve().parents[1]
    target = pathlib.Path(os.environ.get("CARGO_TARGET_DIR") or root / "target")
    return target / "debug" / f"yunfeng-team-node{suffix}"


class NodeHTTPError(OSError):
    def __init__(self, status, body):
        self.status = status
        super().__init__(f"HTTP {status}: {body.get('error', {}).get('code', 'UNKNOWN')}")


class TeamNode:
    def __init__(self, binary, directory, name):
        self.binary = binary
        self.directory = directory
        self.name = name
        self.process = None
        self.address = None

    def start(self):
        bind = self.address.removeprefix("http://") if self.address else "127.0.0.1:0"
        self.address = None
        self.directory.mkdir(exist_ok=True)
        ready_log = self.directory / "ready.log"
        with ready_log.open("wb") as stdout:
            self.process = subprocess.Popen(
                [str(self.binary), "--data-dir", str(self.directory), "--name", self.name, "--bind", bind],
                stdin=subprocess.DEVNULL,
                stdout=stdout,
                stderr=subprocess.DEVNULL,
            )

        def ready_line():
            require(self.process.poll() is None, f"{self.name} 启动失败")
            output = ready_log.read_bytes()
            return output.partition(b"\n")[0] if b"\n" in output else None

        node = json.loads(wait_for(ready_line, f"{self.name} 启动超时"))
        require(node["address"].startswith("http://127.0.0.1:"), "节点地址不是 IPv4 回环")
        self.token = (self.directory / "control.token").read_text(encoding="utf-8").strip()
        self.address = node["address"]
        self.id = node["id"]
        return self

    def call(self, action, *, credential=None, **fields):
        route = "/v1/local" if credential is None else "/v1/member"
        token = self.token if credential is None else credential
        request = urllib.request.Request(
            self.address + route,
            data=json.dumps({"action": action, **fields}).encode("utf-8"),
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
            method="POST",
        )
        try:
            with OPENER.open(request, timeout=20) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            with error:
                raise NodeHTTPError(error.code, json.load(error)) from None

    def snapshot(self):
        return self.call("snapshot")["snapshot"]

    def stop(self):
        if self.process is None or self.process.poll() is not None:
            return
        try:
            if self.address:
                self.call("shutdown")
                self.process.wait(timeout=6)
                return
        except (OSError, subprocess.TimeoutExpired):
            pass
        self.process.terminate()
        try:
            self.process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait()


def reject(status, operation):
    try:
        operation()
    except NodeHTTPError as error:
        require(error.status == status, f"预期 HTTP {status}，收到 {error}")
    else:
        raise AssertionError(f"操作应返回 HTTP {status}")


def add_members(node):
    members = {}
    for kind, name in MEMBER_SPECS:
        member = {
            "id": str(uuid.uuid4()),
            "profile": {
                "name": name,
                "kind": kind,
                "access": "contributor",
                "summary": "隔离流程演练",
                "enabled": True,
                "robotControl": False,
                "assistant": (
                    {"model": "fixture", "provider": "local", "skills": ["记录"]}
                    if kind == "agent" else None
                ),
                "robot": (
                    {"kind": "arm", "model": "fixture", "capabilities": ["joints"]}
                    if kind == "robot" else None
                ),
            },
        }
        node.call("member", member=member)
        members[kind] = member
    return members


def relation_on_all(nodes, child, parent):
    def saved():
        for node in nodes:
            relations = {row["memberId"]: row["parentId"] for row in node.snapshot()["relations"]}
            if child not in relations or relations[child] != parent:
                return False
        return True

    wait_for(saved, "成员关系未自动同步")


def assign(node, child, parent):
    node.call("relation", relation={"memberId": child, "parentId": parent})


def child_ids(node, credential):
    return {member["id"] for member in node.call("children", credential=credential)}


def member_functions(nodes, members):
    host, _neighbor, guest = nodes
    human_id = members["human"]["id"]
    human_token = host.call("grant", id=human_id)["token"]
    message_id = str(uuid.uuid4())
    host.call("message", credential=human_token, id=message_id, text="实验登记已复核")
    wait_for(
        lambda: any(
            message["id"] == message_id for message in guest.snapshot()["messages"]
        ),
        "协作者消息未同步到第三节点",
    )

    program_id = members["program"]["id"]
    program_token = host.call("grant", id=program_id)["token"]
    host.call("presence", credential=program_token, status="working")
    wait_for(
        lambda: all(
            any(
                card["memberId"] == program_id and card["status"] == "working"
                for card in node.snapshot()["presence"]
            )
            for node in nodes
        ),
        "电脑工作状态未跨两跳自动同步",
    )

    robot_id = members["robot"]["id"]
    robot_token = host.call("grant", id=robot_id)["token"]
    result = host.call("robotAuthorize", credential=robot_token, operation="telemetry")
    require(result["authorized"], "机械臂遥测未获授权")
    reject(403, lambda: host.call("robotAuthorize", credential=robot_token, operation="joints"))


def organization(nodes, members):
    host, neighbor, guest = nodes
    human, agent = members["human"]["id"], members["agent"]["id"]
    agent_token = host.call("grant", id=agent)["token"]
    neighbor_token = neighbor.call("grant", id=neighbor.id)["token"]
    assign(host, agent, human)
    relation_on_all(nodes, agent, human)
    assign(guest, guest.id, agent)
    relation_on_all(nodes, guest.id, agent)
    require(child_ids(host, agent_token) == {guest.id}, "Agent 未获得直属成员")
    require(child_ids(neighbor, neighbor_token) == set(), "邻居提前看到了其他上级的成员")
    reject(400, lambda: assign(host, human, guest.id))
    reject(403, lambda: assign(host, guest.id, human))
    reject(400, lambda: host.call("relation", credential=agent_token,
                                  relation={"memberId": agent, "parentId": None}))

    assign(guest, guest.id, neighbor.id)
    relation_on_all(nodes, guest.id, neighbor.id)
    require(child_ids(host, agent_token) == set(), "改挂后旧上级仍能读到成员")
    require(child_ids(neighbor, neighbor_token) == {guest.id}, "改挂后新上级无法读到成员")
    assign(guest, guest.id, None)
    relation_on_all(nodes, guest.id, None)
    require(child_ids(neighbor, neighbor_token) == set(), "解除关系后仍能读到成员")

    members["agent"]["profile"]["access"] = "observer"
    host.call("member", member=members["agent"])
    reject(403, lambda: host.call("message", credential=agent_token,
                                  id=str(uuid.uuid4()), text="权限回归"))
    host.stop()
    host.start()
    identity = host.call("identity", credential=agent_token)
    require(identity["id"] == agent and identity["profile"]["access"] == "observer",
            "重启后成员资料或权限丢失")
    relation_on_all(nodes, agent, human)
    relation_on_all(nodes, guest.id, None)


def runtime_package(host, recipient, team_id, kind):
    manifest = {"formatVersion": 1, "packageId": str(uuid.uuid4()), "teamId": team_id,
                "kind": kind, "sourceMemberId": host.id, "targetMemberId": recipient.id,
                "targetNodeId": recipient.id, "environment": {"os": "fixture", "arch": "fixture",
                "runtimeAbi": "sample-v1"}}
    entries = {
        "manifest.json": json.dumps(manifest).encode(),
        "config/runtime.json": b'{"mode":"sample"}',
        "plugins/example/plugin.json": b'{"id":"example","version":"1"}',
        "resources/README.md": b"Sample resource for the transfer test.\n",
    }
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as package:
        for name, content in entries.items():
            package.writestr(name, content)
    payload = buffer.getvalue()
    digest = hashlib.sha256(payload).hexdigest()
    name = f"{kind}.zip"
    files = host.call("share", name=name, data=base64.b64encode(payload).decode())["files"]
    shared = next(file for file in files if file["name"] == name)
    wait_for(lambda: any(file["id"] == shared["id"] for file in recipient.call("snapshot")["files"]),
             "运行时样本包未跨团队节点到达")
    response = recipient.call("file", id=shared["id"])
    received = base64.b64decode(response["data"], validate=True)
    require(received == payload and response["sha256"] == shared["sha256"] == digest,
            "运行时样本包摘要或内容不一致")
    with zipfile.ZipFile(io.BytesIO(received)) as package:
        require(set(package.namelist()) == entries.keys(), "运行时样本包条目不一致")
        require(all(package.read(name) == content for name, content in entries.items()),
                "运行时样本包资源不一致")
    return {"kind": kind, "sizeBytes": len(payload), "digestVerified": True}


def exercise(binary, directory):
    with contextlib.ExitStack() as stack:
        nodes = []
        for label in ("A", "B", "C"):
            node = TeamNode(binary, directory / label, label)
            stack.callback(node.stop)
            nodes.append(node.start())
        host, neighbor, guest = nodes
        require(len({node.id for node in nodes}) == 3, "节点标识意外重合")
        team = host.call("create", name="隔离团队流程")["snapshot"]["team"]
        require(team["name"] == "隔离团队流程", "团队未创建")
        members = add_members(host)
        invite = host.call("invite")
        neighbor.call("join", invitation=invite)
        neighbor.call("join", invitation=invite)
        reject(403, lambda: guest.call("join", invitation=invite))
        guest.call("join", invitation=neighbor.call("invite"))
        wait_for(
            lambda: all(
                node.snapshot()["team"]["id"] == team["id"]
                and len(node.snapshot()["participants"]) == 7
                for node in nodes
            ),
            "成员未跨两跳自动同步",
        )
        for node in nodes:
            snapshot_members = {card["id"]: card for card in node.snapshot()["participants"]}
            for member in members.values():
                card = snapshot_members[member["id"]]
                require(card["nodeId"] == host.id and card["profile"] == member["profile"],
                        "同步成员资料或宿主不一致")
        reject(403, lambda: neighbor.call("member", member=members["agent"]))
        member_functions(nodes, members)
        organization(nodes, members)
        runtime_packages = [runtime_package(host, guest, team["id"], kind)
                            for kind in ("agent-runtime", "robot-runtime")]

    return {
        "status": "passed",
        "nodes": 3,
        "memberKinds": [kind for kind, _name in MEMBER_SPECS],
        "steps": ["createTeam", "addMembers", "acceptInvitation", "assign", "reassign", "detach"],
        "invitationReuseRejected": True,
        "cycleRejected": True,
        "foreignHostEditRejected": True,
        "memberControlRejected": True,
        "organizationAndPermissionSurviveRestart": True,
        "memberFunctions": {
            "human": "messageSynced",
            "agent": "childrenAndPermissions",
            "program": "presenceSynced",
            "robot": "telemetryAuthorizedAndJointsDenied",
        },
        "explicitSyncRequests": 0,
        "sharedRuntimeFixtures": runtime_packages,
    }


def main():
    parser = argparse.ArgumentParser(description="启动真实隔离节点并验收团队流程")
    parser.add_argument("--binary", type=pathlib.Path, default=default_binary(), help="团队节点可执行文件")
    parser.add_argument("--report", type=pathlib.Path, help="写入不含凭据的 JSON 报告")
    args = parser.parse_args()
    binary = args.binary.resolve()
    if not binary.is_file():
        parser.error("找不到团队节点。先在 team-service 内运行 cargo build --features node")
    with tempfile.TemporaryDirectory(prefix="yunfeng-team-workflow-") as directory:
        report = exercise(binary, pathlib.Path(directory))
    message = json.dumps(report, ensure_ascii=False, indent=2)
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(message + "\n", encoding="utf-8")
    print(f"{message}")


if __name__ == "__main__":
    main()
