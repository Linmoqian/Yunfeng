/* 组合引导、真实连接与演示电脑，隔离各工作区的生命周期
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { useState } from "react";
import { MotionConfig } from "motion/react";
import { ArrowRight, Moon, Sun, X } from "lucide-react";
import { useGateway } from "./hooks/useGateway";
import { useRemoteDesktop } from "./hooks/useRemoteDesktop";
import { useTheme } from "./hooks/useTheme";
import { useBack } from "./hooks/useBack";
import { loadNotificationsEnabled, saveNotificationsEnabled } from "./lib/notifications";
import { SettingsSheet } from "./components/SettingsSheet";
import { RemoteDesktopPanel } from "./components/RemoteDesktopPanel";
import { ConnectionBanner } from "./components/ConnectionBanner";
import { ComputerPicker } from "./components/ComputerPicker";
import { Workspace } from "./components/Workspace";
import { MapleMark } from "./components/MapleMark";
import { WindowControls } from "./components/WindowControls";
import { Button } from "./components/ui/button";
import type { Panel, Tool } from "./components/Sidebar";
import { DemoComputer, type DemoId } from "./demo/computers";
import { useDemoTeam } from "./demo/team";
import { Tools } from "./demo/Tools";

function Welcome({ connect, demo }: { connect: () => void; demo: () => void }) {
  return <main className="welcome">
    <WindowControls />
    <MapleMark size={66} />
    <h1>云枫</h1>
    <p>连接电脑，随时查看项目进展，<br />回复消息和处理审批。</p>
    <Button onClick={connect}>连接电脑<ArrowRight size={17} /></Button>
    <Button variant="ghost" onClick={demo}>体验演示</Button>
  </main>;
}

function App() {
  const [computers] = useState(() => ({ office: new DemoComputer("office"), studio: new DemoComputer("studio") }));
  const [selected, choose] = useState<DemoId | null>(null);
  const pc = selected ? computers[selected] : null;
  const [panel, show] = useState<Panel | "remote" | null>(null);
  const team = useDemoTeam(pc);
  const [landing, setLanding] = useState<"new" | "team">();
  const [fromEditor, setFromEditor] = useState(false);
  const gateway = useGateway(!pc);
  const remote = useRemoteDesktop();
  const { theme, setTheme } = useTheme();
  const [notify, setNotify] = useState(loadNotificationsEnabled);
  const client = pc ?? gateway.client;
  const tool: Tool | undefined = panel === "terminal" || panel === "files" ? panel : undefined;
  const close = () => show(null);
  const [workspaceBack, setBack] = useState<(() => void) | undefined>();
  useBack(panel ? close : workspaceBack);

  const switchComputer = (id: DemoId | null) => {
    const creating = fromEditor && panel === "computers" && id !== selected;
    setLanding(panel === "team" ? "team" : creating ? "new" : undefined);
    choose(id);
    if (!id && !gateway.configured) show("settings");
    else if (!tool) close();
  };
  const openPanel = (name: Panel, creating = false) => {
    setFromEditor(creating && name === "computers");
    if (name === "pair") {
      setLanding(undefined);
      choose(null);
      show("settings");
    } else show(name);
  };

  return <MotionConfig reducedMotion="user">
    <div className="mobile-root">
      {pc && tool && <div className="demo-label"><span>演示数据 · {pc.name}</span>
        <button onClick={() => switchComputer(null)}>{gateway.configured ? "返回我的电脑" : "连接电脑"}</button>
      </div>}
      {!pc && <ConnectionBanner online={gateway.online} onRetry={() => void gateway.checkOnline()} />}
      {client ? <Workspace key={selected ?? gateway.connectionId}
        client={client} demo={!!pc} computer={pc?.name ?? "我的电脑"} online={pc ? true : gateway.online}
        notify={!pc && notify} landing={landing} team={team} onPanel={openPanel}
        setBack={setBack} hidden={!!pc && !!tool} /> :
        <Welcome connect={() => show("settings")} demo={() => switchComputer("office")} />}
      {pc && tool && <Tools tool={tool} pc={pc} close={close} />}
      {(panel === "computers" || panel === "team" || (!pc && tool)) && <ComputerPicker current={selected}
        configured={gateway.configured} requested={panel === "team" ? "team" : tool} select={switchComputer} close={close} />}
      {pc && panel === "settings" && <div className="action-sheet-backdrop" onClick={close}>
        <section className="action-sheet pc-picker" onClick={e => e.stopPropagation()}>
          <header className="action-sheet-header">演示设置<button className="icon-button"
            title="关闭" onClick={close}><X size={17} /></button></header>
          <button onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
            {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
            {theme === "dark" ? "浅色主题" : "深色主题"}</button>
          <button onClick={() => { switchComputer(null); show("settings"); }}>退出演示并打开连接设置</button>
        </section>
      </div>}
      {!pc && panel === "settings" && <SettingsSheet open gateway={gateway} theme={theme} onThemeChange={setTheme}
        remote={remote} notificationsEnabled={notify}
        onNotificationsChange={value => { setNotify(value); saveNotificationsEnabled(value); }}
        onOpenRemote={() => show("remote")} onClose={close} />}
      {!pc && panel === "remote" && <RemoteDesktopPanel remote={remote} onClose={close} />}
    </div>
  </MotionConfig>;
}
export default App;
