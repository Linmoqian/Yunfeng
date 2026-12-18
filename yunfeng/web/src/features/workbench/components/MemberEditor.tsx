/* 成员铭牌编辑；权限由 Rust 保存，设备资料不表示已经连接真实机器人。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { Button, Input, Modal, Select, Switch } from "antd";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";
import type { MemberCard, MemberKind, MemberProfile } from "../services/collaborationService";
import { MemberKindIcon } from "./MemberKindIcon";
import styles from "./TeamMembers.module.css";
export const kindLabels = { human: "人类", agent: "Agent", program: "程序", robot: "实体机器人" };
export const accessLabels = { observer: "只读", contributor: "协作", editor: "维护" };
export const robotLabels = { vehicle: "车辆", drone: "无人机", arm: "机械臂", other: "其他设备" };
const memberKindOptions = (Object.keys(kindLabels) as MemberKind[]).map((value) => ({ value, label: kindLabels[value] }));
const blank: MemberProfile = { name: "", kind: "human", access: "observer", summary: "", enabled: true, robotControl: false, assistant: null, robot: null };
const commandHints = { vehicle: "drive", drone: "takeoff, land, velocity", arm: "joints, gripper", other: "设备适配器支持的指令" };
const accessHints = { observer: "查看团队资料", contributor: "查看资料、发消息和共享文件", editor: "查看资料、发消息、共享文件和编辑公告" };
const tags = (text: string) => [...new Set(text.split(/[,，]/).map((v) => v.trim()).filter(Boolean))];

function renderKind(kind: MemberKind, label: ReactNode) {
  return <span className={styles.kindLabel}><MemberKindIcon kind={kind} />{label}</span>;
}

export function MemberEditor({ member, save, close }: { member: MemberCard | null; save: (id: string, profile: MemberProfile) => Promise<boolean>; close: () => void }) {
  const [profile, setProfile] = useState<MemberProfile>(() => structuredClone(member?.profile ?? blank));
  const [id] = useState(() => member?.id ?? crypto.randomUUID());
  const inFlight = useRef(false);
  const settingsId = useId();
  const [showSettings, setShowSettings] = useState(Boolean(member));
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [skills, setSkills] = useState(member?.profile.assistant?.skills.join(", ") ?? "");
  const [capabilities, setCapabilities] = useState(member?.profile.robot?.capabilities.join(", ") ?? "");
  const { assistant, robot } = profile;

  function changeKind(kind: MemberKind) {
    setSkills("");
    setCapabilities("");
    setProfile({
      ...profile,
      kind,
      robotControl: false,
      assistant: kind === "agent" ? { model: "", provider: "", skills: [] } : null,
      robot: kind === "robot" ? { kind: "vehicle", model: "", capabilities: [] } : null,
    });
  }

  async function submit() {
    if (inFlight.current || !profile.name.trim()) return;
    inFlight.current = true;
    setSaving(true);
    setFailed(false);
    const next = {
      ...profile,
      name: profile.name.trim(),
      assistant: assistant ? { ...assistant, skills: tags(skills) } : null,
      robot: robot ? { ...robot, capabilities: tags(capabilities) } : null,
    };
    try {
      if (await save(id, next)) close();
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return (
    <Modal centered
      open
      title={member ? "成员资料" : "添加成员"}
      width={420}
      onCancel={saving ? undefined : close}
      mask={{ closable: !saving }}
      keyboard={!saving}
      closable={!saving}
      footer={null}
    >
      <form className={styles.editor} onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <label>成员名称
          <Input autoFocus placeholder="输入成员名称" maxLength={80} value={profile.name} disabled={saving}
            onChange={(event) => setProfile({ ...profile, name: event.target.value })} />
        </label>
        <label>身份
          <Select<MemberKind, (typeof memberKindOptions)[number]>
            aria-label="成员身份" value={profile.kind} disabled={saving} onChange={changeKind}
            options={memberKindOptions}
            labelRender={() => renderKind(profile.kind, kindLabels[profile.kind])}
            optionRender={({ data }) => renderKind(data.value, data.label)} />
        </label>
        {robot && <label>设备类型
          <Select aria-label="机器人类型" value={robot.kind} disabled={saving}
            options={Object.entries(robotLabels).map(([value, label]) => ({ value, label }))}
            onChange={(kind) => {
              setCapabilities("");
              setProfile({ ...profile, robot: { ...robot, kind, capabilities: [] } });
            }} />
        </label>}
        <Button type="text" size="small" className={styles.settingsToggle}
          aria-expanded={showSettings} aria-controls={showSettings ? settingsId : undefined}
          icon={showSettings ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          disabled={saving} onClick={() => setShowSettings(!showSettings)}>
          更多设置
        </Button>
        {showSettings && <div id={settingsId} className={styles.details}>
          <label>权限
            <Select aria-label="成员权限" aria-describedby={`${settingsId}-access`} value={profile.access} disabled={saving}
              onChange={(access) => setProfile({ ...profile, access })}
              options={Object.entries(accessLabels).map(([value, label]) => ({ value, label }))} />
          </label>
          <p id={`${settingsId}-access`} className={styles.hint}>{accessHints[profile.access]}</p>
          <label>概述
            <Input.TextArea aria-label="成员概述" autoSize={{ minRows: 2, maxRows: 3 }} maxLength={240}
              value={profile.summary} disabled={saving}
              onChange={(event) => setProfile({ ...profile, summary: event.target.value.replace(/[\r\n]/g, " ") })} />
          </label>
          {assistant && <>
            <div className={styles.row}>
              <label>模型
                <Input aria-label="助手模型" maxLength={80} value={assistant.model} disabled={saving}
                  onChange={(event) => setProfile({ ...profile, assistant: { ...assistant, model: event.target.value } })} />
              </label>
              <label>提供方
                <Input aria-label="助手提供方" maxLength={80} value={assistant.provider} disabled={saving}
                  onChange={(event) => setProfile({ ...profile, assistant: { ...assistant, provider: event.target.value } })} />
              </label>
            </div>
            <label>技能
              <Input aria-label="助手技能" placeholder="用逗号分隔，最多 16 项" value={skills} disabled={saving}
                onChange={(event) => setSkills(event.target.value)} />
            </label>
          </>}
          {robot && <>
            <label>型号
              <Input aria-label="机器人型号" maxLength={80} value={robot.model} disabled={saving}
                onChange={(event) => setProfile({ ...profile, robot: { ...robot, model: event.target.value } })} />
            </label>
            <label>指令能力
              <Input aria-label="机器人指令能力" placeholder={commandHints[robot.kind]} value={capabilities} disabled={saving}
                onChange={(event) => setCapabilities(event.target.value)} />
            </label>
            <label className={styles.switch}>允许设备控制
              <Switch aria-label="允许设备控制" size="small" checked={profile.robotControl} disabled={saving}
                onChange={(robotControl) => setProfile({ ...profile, robotControl })} />
            </label>
            {profile.robotControl && <p className={styles.hint}>设备控制需要连接硬件适配器。</p>}
          </>}
          <label className={styles.switch}>启用成员
            <Switch aria-label="启用成员" size="small" checked={profile.enabled} disabled={saving}
              onChange={(enabled) => setProfile({ ...profile, enabled })} />
          </label>
        </div>}
        {failed && <p role="alert" className={styles.error}>保存未完成，草稿已保留。请检查资料后重试。</p>}
        <div className={styles.actions}>
          <Button type="text" disabled={saving} onClick={close}>取消</Button>
          <Button type="primary" htmlType="submit" aria-label={member ? "保存成员" : "添加成员"}
            loading={saving} disabled={!profile.name.trim()}>{member ? "保存" : "添加"}</Button>
        </div>
      </form>
    </Modal>
  );
}
