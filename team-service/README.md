# Yunfeng 团队服务

独立 Rust crate。`Store` 与 `model` 管理团队、公告和消息，不依赖 Tauri；桌面 `collaboration_action` 直接复用它们。可选 `node` feature 提供本机 HTTP 控制、mDNS 发现和双向 TLS 可信电脑节点，桌面启用该 feature，通过现有 IPC 的节点绑定调用此服务。每个节点的数据目录、安装 ID、控制凭据和数据库均独立，邻居之间直接交换事件，没有固定中心角色。

## 启动与验收

```sh
cargo build --features node
./target/debug/yunfeng-team-node --data-dir /tmp/yunfeng-node-a --name A --bind 127.0.0.1:19001
./target/debug/yunfeng-team-node --data-dir /tmp/yunfeng-node-b --name B --bind 127.0.0.1:19002
./target/debug/yunfeng-team-node --data-dir /tmp/yunfeng-node-c --name C --bind 127.0.0.1:19003
```

每条启动命令在独立终端运行。数据目录应专属于该节点；重启沿用原名称、目录和稳定端口。默认监听 `127.0.0.1:0`，stdout 仅输出实际地址与节点身份。控制令牌保存在目录内的 `control.token`，不作为命令参数或日志输出；数据目录权限 0700，凭据文件 0600。同一目录只允许一个服务实例，进程退出后文件锁自动释放。不要将测试节点指向运行中桌面应用的数据目录。

### 团队流程演练

```sh
cargo build --features node
python tests/team_workflow.py
```

脚本启动三个独立 Rust 节点，每个节点使用自己的临时 SQLite 库。A 新建团队并登记人类、Agent、电脑和机械臂。B 接受 A 的邀请，C 接受 B 的邀请。节点自动传播成员资料和关系，依次验证挂接、改挂、解除关系与重启恢复。

人类通过成员凭据发消息，电脑上报工作状态，Agent 查询直属成员，机械臂验证遥测和关节权限。原受邀节点可以重试加入，同一张邀请也会拒绝其他节点。脚本还验证越权修改和循环关系。结束时退出节点并清理临时数据。

脚本用既有共享文件接口从 A 向两跳之外的 C 同步 Agent 和实体机器人的模拟运行时包。每包包含配置、插件清单和资源，接收端核对 SHA-256、字节及压缩包条目。样本只在临时节点之间传输和读取。

脚本从 `CARGO_TARGET_DIR` 或默认的 `target/debug` 查找节点。已有编译产物时可用 `--binary <可执行文件>` 指定节点，用 `--report <JSON 文件>` 保存演练结果。报告只记录步骤、成员类型和验证结果。

### 节点回归

```sh
cargo test --features node
cargo clippy --all-targets --features node -- -D warnings
python3 tests/local_nodes.py
python3 tests/local_nodes.py --presence --report /tmp/yunfeng-presence-report.json
```

验收脚本启动三个真实进程，在临时目录形成 A—B—C，验证四类成员资料同步、外宿主改写拒绝、成员凭据与权限重启保留、跨邻居消息/公告、原始源码文件与 SHA-256、重复同步、公告收敛、错误凭据、非法文件名、停机与重启恢复，最后停止节点并清理该脚本自己的临时数据。可用 `--report <文件>` 输出不含凭据的结果。

`--presence` 复用这三个实例，额外验证在线、工作中、空闲状态跨两跳同步、直属可见范围、重复转发不续期、宿主重启不恢复本人旧状态、保持其他节点心跳时实等90秒断线过期，以及重启重新上报后的恢复。状态不进入事件日志，验收报告不含凭据。

## 最小调用方式

`POST /v1/local` 接受 JSON `action`，Header 为 `Authorization: Bearer <本机 control.token 内容>`。以下 Python 示例从本机文件读取凭据，变量 `node_url` 使用启动输出的地址：

```python
import json, pathlib, urllib.request
node_url = "http://127.0.0.1:19001"
token = pathlib.Path("/tmp/yunfeng-node-a/control.token").read_text()
def call(action):
    request = urllib.request.Request(node_url + "/v1/local",
        data=json.dumps(action).encode(),
        headers={"Content-Type": "application/json", "Authorization": "Bearer " + token})
    with urllib.request.urlopen(request, timeout=20) as response:
        return json.load(response)
state = call({"action": "create", "name": "本地团队"})
invitation = call({"action": "invite"})  # 敏感配对票据，仅交给要加入的本机节点
```

B 使用自己的控制接口调用 `join`，传入 A 的 invitation；C 可用 B 的 invitation 加入。`message`、`board` 和 `share` 先保存本机，服务自动与直接邻居双向交换，A—B—C 的成员、关系、公告和共享文件会沿路径持续合并，无需手动 `sync` 或打开桌面。成功后约2秒再次交换，失败按2、4、8、16秒退避重试，重启后沿用已配对邻居。单个有界网络工作线程不持有数据库，入口可继续接收邻居交换和本地请求。交换同时传递成员心跳剩余租约，不把临时状态加入事件日志；重复转发不续命，成员仍需约20秒续报，90秒未续报离线。`autoSync.failedPeers` 提供简短诊断；`sync` 保留为可选人工诊断。

文件 `share` 接收显示名称与最多 1MiB 的 Base64 字节，服务计算 SHA-256，接收方再次验证；`file` 按 UUID 读取内容。服务不会接受任意磁盘路径、遍历目录或自动写出下载文件。文件字节只保存在本地数据库的事件中，前端快照仅返回清单。

成员使用独立 `/v1/member` 入口和每成员凭据；管理员登记身份与权限后签发凭据，成员不能使用节点控制动作。成员只可观察本人和直属下级；管理员用 relation 动作管理单父关系，成员无法查询上级或读取跨层文件。写入响应与查询共用过滤边界。公共父类及 human/agent/program/robot 继承由 [TypeScript SDK](sdk/README.md) 提供，机器人另按车辆、无人机、机械臂继承设备方法。桌面铭牌只保存资料，不自动启动助手或连接设备。

完整契约见 [节点接口](../docs/api/2026-10-17-team-node.md)。桌面内的本地公告/消息和独立服务共享核心与存储格式，桌面可从通讯录的“节点连接”输入回环地址并选择节点数据目录，连接后自动同步状态、消息、公告与直属关系。中央“关系图”可查看铭牌和直属成员，断线保留当前内容并自动重试，显式断开后返回原本地团队。Rust 读取凭据，前端只展示连接身份；多跳中继节点由服务自动同步，桌面只读取快照。局域网发现、证书认证与加密传输使用下述可信电脑通道；事件签名多跳和自动文件目录同步未实现。

固定有线拓扑可使用 [SSH 回环隧道适配](wired-ssh/README.md) 连接跨设备节点；适配不改变现有节点协议或成员权限，跨设备团队同步仍需现场验证。

## 数据与边界

`store.sqlite3` 是事实来源：业务记录与不可变同步事件在同一事务提交，导入失败整批回滚。公告以 `(Lamport clock, origin UUID, event UUID)` 的最大值收敛；这是确定性冲突规则，不代表时间较晚的人工修改一定获胜。消息按 UUID 去重，界面按本地入库顺序展示；各节点顺序可能不同。每队同步日志最多1000事件、6MiB，单文件最多1MiB；这是有界的本机验证版本，未实现日志压缩和历史分页。

首版只接受 IP 字面量的回环 HTTP 地址，拒绝公网/局域网地址、URL 凭据、查询参数、重定向及浏览器 Origin。显式邀请有效十分钟且只用于一条节点连接；控制凭据不交给邻居，每条边的两个方向各有独立团队范围凭据。已配对节点在其团队内相互信任，事件未做来源签名，不可用于不可信或跨机器网络。

自动同步验收：`python3 team-service/tests/auto_nodes.py --report /tmp/yunfeng-auto-nodes.json`。启动真实三个节点，全程禁止 sync 请求，实等90秒验证中继断线、旧状态过期、关系与公告补齐、入口重启和自动恢复；结束后回收全部节点。


## 自动发现与可信电脑

桌面绑定本机节点后，在团队通讯录的“附近电脑”核对并确认双方配对码，在“电脑授权”登记本机人类所有者并一次开启关系管理。可信电脑随后自动同步团队、匹配本机 Agent，并允许通过组织图拖动或键盘详情配置远程 Agent。撤销授权停止新的远程修改，撤销信任停止该电脑同步，历史关系保留。

TLS 端口首次分配后持久化；云电脑可设置 `YUNFENG_TEAM_TLS_BIND`，在另一台电脑填写可达的 HTTPS IP 地址。mDNS 不跨子网，发现结果不自动授予信任。新电脑需先配对团队创建电脑；多电脑共享依赖通过各宿主直接信任完成，本版不转发未签名来源。现有不同团队不自动合并。

接口、安全边界和有界资源见 [可信电脑接口](../docs/api/2026-10-17-team-node.md#可信电脑通道2026-10-28)。`cargo test --features node node::network::tests` 覆盖真实本机 TLS 双/三节点链路；多台物理电脑、防火墙与云端可达性仍需现场验收。
