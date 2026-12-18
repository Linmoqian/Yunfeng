/* 电脑自动发现、双侧短码核对及可信电脑撤销；操作沿用本机节点控制入口。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { Button, Input } from "antd";
import { useState } from "react";
import type { TeamWorkspace } from "../hooks/useTeamWorkspace";
import styles from "./TeamWorkspace.module.css";

export function TeamNetwork({ state }: { state: TeamWorkspace }) {
  const [address, setAddress] = useState("");
  const network = state.snapshot?.network;
  const locked = state.busy || !state.available || state.connectionLost;
  if (!network) return <p className={styles.hint}>节点尚未启用电脑发现，请重启更新后的团队节点。</p>;
  return <div className={styles.fields}>
    <p className={styles.hint}>局域网电脑会自动显示。两台电脑核对相同配对码并分别确认后建立信任；电脑授权开启后自动配置 Agent。</p>
    {network.endpoints?.map((endpoint) => <p key={endpoint} className={styles.identifier}>本机连接地址：{endpoint}</p>)}
    {network.error && <p role="alert" className={styles.saveError}>{network.error}</p>}
    {network.candidates.map((peer) => <div className={styles.peer} key={peer.id}><strong>{peer.name}</strong><small>{peer.address}</small><Button disabled={locked || network.trusted.some((p) => p.id === peer.id)} onClick={() => void state.network("pair", { address: peer.address })}>配对</Button></div>)}
    {!network.candidates.length && <p className={styles.hint}>正在发现局域网电脑；云电脑可填写连接地址。</p>}
    <form className={styles.peer} onSubmit={(event) => { event.preventDefault(); if (!locked && address.trim()) void state.network("pair", { address: address.trim() }); }}>
      <Input aria-label="电脑连接地址" value={address} onChange={(event) => setAddress(event.target.value)} placeholder="https://电脑地址:端口" />
      <Button htmlType="submit" disabled={locked || !address.trim()}>连接电脑</Button>
    </form>
    {network.pairings.filter((p) => !!p.code && p.expires > Date.now() && !network.trusted.some((t) => t.id === p.peer.id)).map((pair) => <div className={styles.peer} key={pair.id}>
      <strong>{pair.peer.name}</strong><p>配对码：<code>{pair.code}</code></p>
      <Button disabled={locked || pair.confirmed} onClick={() => void state.network("confirm", { id: pair.id, code: pair.code })}>{pair.confirmed ? "等待对方确认" : "两台电脑的配对码一致"}</Button>
    </div>)}
    {network.trusted.map((peer) => <div className={styles.peer} key={peer.id}><strong>{peer.name}</strong><p>{peer.allowed ? "已允许管理 Agent 关系" : "电脑所有者尚未授权"}</p><Button disabled={locked} onClick={() => void state.network("revoke", { id: peer.id })}>撤销信任</Button></div>)}
  </div>;
}
