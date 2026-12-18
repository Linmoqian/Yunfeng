# 通过 SSH 双向回环转发连接跨设备的 Yunfeng 团队节点。
# Created on 2026-10-28
# @author: https://github.com/Linmoqian
import argparse
import json
import re
import subprocess
import sys
import time
from pathlib import Path


class TunnelSupervisor:
    def __init__(self, config):
        self.local_port = self.port(config.get("local_port"))
        self.peers = config.get("peers")
        if not isinstance(self.peers, list) or not 1 <= len(self.peers) <= 8:
            raise ValueError("peers 必须包含 1 至 8 个节点")
        used_ports = {self.local_port}
        hosts = set()
        for peer in self.peers:
            if not isinstance(peer, dict) or set(peer) != {"ssh_host", "port"}:
                raise ValueError("每个节点只接受 ssh_host 和 port")
            host = peer["ssh_host"]
            port = self.port(peer["port"])
            if not isinstance(host, str) or not re.fullmatch(r"[\w][\w.-]{0,127}", host):
                raise ValueError("ssh_host 必须是 SSH 配置别名")
            if host in hosts or port in used_ports:
                raise ValueError("节点别名和端口必须互不重复")
            hosts.add(host)
            used_ports.add(port)
        self.processes = {}
        self.retry_at = {}

    @staticmethod
    def port(value):
        if type(value) is not int or not 1024 <= value <= 65535:
            raise ValueError("端口必须是 1024 至 65535 的整数")
        return value

    def command(self, peer):
        remote_port = peer["port"]
        return [
            "ssh", "-N", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes",
            "-o", "ExitOnForwardFailure=yes", "-o", "ConnectTimeout=8",
            "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=3",
            "-L", f"127.0.0.1:{remote_port}:127.0.0.1:{remote_port}",
            "-R", f"127.0.0.1:{self.local_port}:127.0.0.1:{self.local_port}",
            peer["ssh_host"]
        ]

    def run(self):
        try:
            while True:
                for peer in self.peers:
                    host = peer["ssh_host"]
                    process = self.processes.get(host)
                    if process and process.poll() is None:
                        continue
                    if time.monotonic() < self.retry_at.get(host, 0):
                        continue
                    print(f"[信息] 连接节点隧道：{host}", flush=True)
                    self.processes[host] = subprocess.Popen(
                        self.command(peer), stdin=subprocess.DEVNULL
                    )
                    self.retry_at[host] = time.monotonic() + 5
                time.sleep(2)
        finally:
            for process in self.processes.values():
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait()


def main():
    parser = argparse.ArgumentParser(description="Yunfeng 团队节点有线 SSH 隧道")
    parser.add_argument("--config", required=True, type=Path)
    parser.add_argument("--check", action="store_true", help="只检查配置，不建立连接")
    args = parser.parse_args()
    try:
        config = json.loads(args.config.read_text(encoding="utf-8-sig"))
        if not isinstance(config, dict) or set(config) != {"local_port", "peers"}:
            raise ValueError("配置只能包含 local_port 和 peers")
        supervisor = TunnelSupervisor(config)
        if args.check:
            print("[成功] 配置有效；未建立 SSH 连接")
            return 0
        supervisor.run()
    except KeyboardInterrupt:
        print("[信息] 已停止隧道")
        return 0
    except (OSError, ValueError, json.JSONDecodeError) as error:
        print(f"[错误] {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
