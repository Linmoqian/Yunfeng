// 设置电脑连接、主题和仅在当前设备生效的提醒。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { useState } from "react";
import { Bell, Check, Monitor, X } from "lucide-react";
import type { Theme } from "@/hooks/useTheme";
import type { UseGatewayResult } from "@/hooks/useGateway";
import type { RemoteDesktopState } from "@/hooks/useRemoteDesktop";
import { requestNotificationPermission } from "@/lib/notifications";
import { Button } from "./ui/button";

interface SettingsSheetProps {
  open: boolean;
  theme: Theme;
  onThemeChange: (t: Theme) => void;
  gateway: UseGatewayResult;
  remote: RemoteDesktopState;
  notificationsEnabled: boolean;
  onNotificationsChange: (enabled: boolean) => void;
  onOpenRemote: () => void;
  onClose: () => void;
}

const THEMES: { id: Theme; label: string; bg: string; border: string }[] = [
  { id: "light", label: "浅色", bg: "#f5f5f7", border: "#d2d2d7" },
  { id: "dark", label: "深色", bg: "#161617", border: "#3a3a3c" },
];

function GatewaySettings({ gateway }: Pick<SettingsSheetProps, "gateway">) {
  const [gatewayUrl, setGatewayUrl] = useState(gateway.settings.baseUrl);
  const [gatewayToken, setGatewayToken] = useState(gateway.settings.token);
  const [testResult, setTestResult] = useState<string | null>(null);
  return (
    <div className="settings-group">
      <div className="settings-label">Agent 网关（任务与对话）</div>
      <label className="field-label" htmlFor="gateway-url">
        地址
        <input
          id="gateway-url"
          value={gatewayUrl}
          placeholder="http://192.168.1.10:8787"
          onChange={(e) => setGatewayUrl(e.target.value)}
        />
      </label>
      <label className="field-label" htmlFor="gateway-token">
        Token
        <input
          id="gateway-token"
          type="password"
          autoComplete="off"
          value={gatewayToken}
          placeholder="YF_GATEWAY_READY 行中的 token"
          onChange={(e) => setGatewayToken(e.target.value)}
        />
      </label>
      <div className="field-row">
        <span>{testResult ?? gateway.testError ?? ""}</span>
        <Button
          size="sm"
          disabled={gateway.testing}
          onClick={() => {
            const next = { baseUrl: gatewayUrl, token: gatewayToken };
            gateway.save(next);
            void gateway.testConnection(next).then((ok) => setTestResult(ok ? "连接成功" : "连接失败"));
          }}
        >
          {gateway.testing ? "测试中…" : "保存并测试"}
        </Button>
      </div>
    </div>
  );
}

function NotificationSettings({ notificationsEnabled, onNotificationsChange }:
  Pick<SettingsSheetProps, "notificationsEnabled" | "onNotificationsChange">) {
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const enableNotifications = async () => {
    const granted = await requestNotificationPermission();
    setNoticeMessage(granted ? "通知已开启" : "未获得系统通知权限");
    onNotificationsChange(granted);
  };

  return (
    <div className="settings-group">
      <div className="settings-label">本机提醒</div>
      <div className="field-row">
        <span>
          {noticeMessage ?? (notificationsEnabled ? "已开启，优先提醒待核对结果和失败任务" : "未开启")}
        </span>
        <div className="field-row-actions">
          <Button
            size="sm"
            variant={notificationsEnabled ? "outline" : "default"}
            onClick={() => {
              if (notificationsEnabled) {
                onNotificationsChange(false);
                setNoticeMessage("通知已关闭");
              } else {
                void enableNotifications();
              }
            }}
          >
            <Bell size={13} />
            {notificationsEnabled ? "关闭" : "开启"}
          </Button>
        </div>
      </div>
      <p className="settings-hint">页面在后台时，合并提醒任务变化。是否显示由系统决定，退出后无法接收远程推送。</p>
    </div>
  );
}

function RemoteSettings({ remote, onOpenRemote }: Pick<SettingsSheetProps, "remote" | "onOpenRemote">) {
  const [backendUrl, setBackendUrl] = useState(remote.backendUrl);
  const [pairCode, setPairCode] = useState("");
  const [pairMessage, setPairMessage] = useState<string | null>(null);
  return (
    <div className="settings-group">
      <div className="settings-label">移动后端（配对与远程屏幕）</div>
      <label className="field-label" htmlFor="backend-url">
        地址
        <input
          id="backend-url"
          value={backendUrl}
          placeholder="http://192.168.1.10:8788"
          onChange={(e) => setBackendUrl(e.target.value)}
        />
      </label>
      <label className="field-label" htmlFor="pair-code">
        配对码（电脑端启动日志）
        <input
          id="pair-code"
          value={pairCode}
          inputMode="numeric"
          placeholder="6 位数字"
          onChange={(e) => setPairCode(e.target.value)}
        />
      </label>
      <div className="field-row">
        <span>{pairMessage ?? (remote.token ? "设备已配对" : "未配对")}</span>
        <div className="field-row-actions">
          {remote.token && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                remote.clearToken();
                setPairMessage("已解除配对");
              }}
            >
              解除
            </Button>
          )}
          <Button
            size="sm"
            onClick={() => {
              remote.setBackendUrl(backendUrl);
              void remote
                .pair(backendUrl, pairCode, "yunfeng-mobile")
                .then(() => setPairMessage("配对成功"))
                .catch((e: unknown) => setPairMessage(e instanceof Error ? e.message : String(e)));
            }}
          >
            配对
          </Button>
        </div>
      </div>
      <div className="field-row">
        <span>查看电脑屏幕（远程桌面）</span>
        <Button size="sm" onClick={onOpenRemote}>
          <Monitor size={14} />
          打开屏幕
        </Button>
      </div>
    </div>
  );
}

export function SettingsSheet(props: SettingsSheetProps) {
  const { open, theme, onThemeChange, onClose } = props;
  if (!open) return null;
  return (
    <div className="settings-backdrop" onClick={onClose}>
      <div className="settings-sheet" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>设置</h2>
          <button type="button" className="icon-button" title="关闭" onClick={onClose}>
            <X size={16} />
          </button>
        </header>

        <div className="settings-group">
          <div className="settings-label">主题</div>
          <div className="theme-grid">
            {THEMES.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`theme-option${theme === t.id ? " is-selected" : ""}`}
                onClick={() => onThemeChange(t.id)}
              >
                <span className="theme-swatch" style={{ background: t.bg, borderColor: t.border }} />
                {t.label}
                {theme === t.id && <Check size={15} />}
              </button>
            ))}
          </div>
        </div>
        <GatewaySettings gateway={props.gateway} />
        <NotificationSettings notificationsEnabled={props.notificationsEnabled} onNotificationsChange={props.onNotificationsChange} />
        <RemoteSettings remote={props.remote} onOpenRemote={props.onOpenRemote} />
      </div>
    </div>
  );
}
