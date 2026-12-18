// Ant Design 主题令牌：与 tokens.css 的 Yunfeng Design Token 同源。
// Created on 2026-12-18
// @author: https://github.com/Linmoqian
// CSS 变量由 global.css 导入，ConfigProvider 通过
// algorithm + token 映射这些语义，保持 Ant 组件与手写样式视觉一致。

import { MotionConfig, useReducedMotion } from "motion/react";
import { ConfigProvider, theme as antdTheme, type ThemeConfig } from "antd";
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";

export type ThemeMode = "system" | "light" | "dark";

interface ThemeContextValue {
  mode: ThemeMode;
  resolvedMode: "light" | "dark";
  setMode: (mode: ThemeMode) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  mode: "system",
  resolvedMode: "light",
  setMode: () => undefined,
});

const STORAGE_KEY = "yunfeng-theme";

function readStoredMode(): ThemeMode {
  const stored = window.localStorage.getItem(STORAGE_KEY);
  // 默认浅色；仅当用户显式选择“跟随系统”时才使用系统偏好。
  return stored === "light" || stored === "dark" || stored === "system" ? stored : "light";
}

export function useThemeMode(): ThemeContextValue {
  return useContext(ThemeContext);
}

/** 生成 Ant Design 主题配置。明暗由 algorithm 切换，token 映射 Yunfeng 语义。 */
export function buildAntdTheme(isDark: boolean, baseToken: Record<string, string | undefined>): ThemeConfig {
  const canvas = baseToken["--yf-bg-canvas"] ?? (isDark ? "#000000" : "#ffffff");
  const surface = baseToken["--yf-bg-surface"] ?? (isDark ? "#2c2c2e" : "#fafafa");
  const raised = baseToken["--yf-bg-elevated"] ?? (isDark ? "#333336" : "#ffffff");
  const textPrimary = baseToken["--yf-text-primary"] ?? (isDark ? "#f5f5f5" : "#1d1d1f");
  const textSecondary = baseToken["--yf-text-secondary"] ?? (isDark ? "#98989d" : "#6e6e73");
  const borderDivider = baseToken["--yf-border-divider"] ?? (isDark ? "#2c2c2e" : "#f0f0f0");
  const borderDefault = baseToken["--yf-border-default"] ?? (isDark ? "#3a3a3c" : "#d2d2d7");
  const brand = baseToken["--yf-brand-primary"] ?? (isDark ? "#d4d4d4" : "#414141");
  const brandHover = baseToken["--yf-brand-hover"] ?? (isDark ? "#eeeeee" : "#242424");
  const onPrimary = baseToken["--yf-brand-on-primary"] ?? (isDark ? "#1d1d1f" : "#ffffff");
  const error = baseToken["--yf-semantic-error"] ?? (isDark ? "#ff453a" : "#ff3b30");
  const success = baseToken["--yf-semantic-success"] ?? (isDark ? "#30d158" : "#34c759");
  const warning = baseToken["--yf-semantic-warning"] ?? (isDark ? "#ff9f0a" : "#ff9500");

  return {
    algorithm: isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
    token: {
      colorPrimary: brand,
      colorPrimaryHover: brandHover,
      colorPrimaryActive: brandHover,
      colorTextLightSolid: onPrimary,
      colorInfo: brand,
      colorSuccess: success,
      colorError: error,
      colorWarning: warning,
      colorBgLayout: canvas,
      colorBgContainer: surface,
      colorBgElevated: raised,
      colorTextBase: textPrimary,
      colorText: textPrimary,
      colorTextSecondary: textSecondary,
      colorBorder: borderDefault,
      colorTextPlaceholder: textSecondary,
      colorTextDescription: textSecondary,
      controlOutline: "color-mix(in srgb, " + brand + " 14%, transparent)",
      motionDurationFast: "0.12s",
      motionDurationMid: "0.18s",
      motionDurationSlow: "0.26s",
      colorBorderSecondary: borderDivider,
      borderRadius: 8,
      fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Noto Sans CJK SC", sans-serif',
      controlHeight: 36,
    },
    components: {
      Button: {
        controlHeight: 40,
        borderRadius: 8,
      },
      Input: {
        controlHeight: 40,
        borderRadius: 8,
      },
      Select: {
        controlHeight: 36,
        borderRadius: 8,
      },
      Modal: {
        borderRadiusLG: 16,
        titleFontSize: 17,
        titleLineHeight: 1.5,
      },
      Tooltip: { borderRadius: 7, fontSize: 12 },
      Popover: { borderRadiusLG: 12 },
      Dropdown: { borderRadiusLG: 12, controlPaddingHorizontal: 10 },
      Message: { borderRadiusLG: 12 },
      Tabs: { inkBarColor: brand, itemSelectedColor: textPrimary, itemColor: textSecondary },
      InputNumber: { controlHeight: 36, borderRadius: 8 },
      DatePicker: { controlHeight: 36, borderRadius: 8 },
      Checkbox: {
        borderRadiusSM: 5,
      },
      Segmented: {
        borderRadius: 8,
        controlHeight: 32,
      },
      Tag: {
        borderRadiusSM: 5,
      },
    },
  };
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<ThemeMode>(readStoredMode);
  const [resolvedMode, setResolvedMode] = useState<"light" | "dark">(() => {
    const stored = readStoredMode();
    if (stored === "dark") return "dark";
    if (stored === "light") return "light";
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onSystemChange = () => {
      if (mode === "system") setResolvedMode(media.matches ? "dark" : "light");
    };
    media.addEventListener("change", onSystemChange);
    return () => media.removeEventListener("change", onSystemChange);
  }, [mode]);

  useEffect(() => {
    if (mode === "system") setResolvedMode(window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    else setResolvedMode(mode);
  }, [mode]);

  const [tokens, setTokens] = useState<Record<string, string | undefined>>({});

  useLayoutEffect(() => {
    // 先应用已解析的主题再读取 token，避免系统深色下首次浅色界面读到深色文字。
    document.documentElement.dataset.theme = resolvedMode;
    document.documentElement.style.colorScheme = resolvedMode;
    if (mode === "system") window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, mode);

    const computed = getComputedStyle(document.documentElement);
    const read = (name: string): string => computed.getPropertyValue(name).trim();
    setTokens({
      "--yf-bg-canvas": read("--yf-bg-canvas") || undefined,
      "--yf-bg-surface": read("--yf-bg-surface") || undefined,
      "--yf-bg-elevated": read("--yf-bg-elevated") || undefined,
      "--yf-text-primary": read("--yf-text-primary") || undefined,
      "--yf-text-secondary": read("--yf-text-secondary") || undefined,
      "--yf-border-divider": read("--yf-border-divider") || undefined,
      "--yf-border-default": read("--yf-border-default") || undefined,
      "--yf-brand-primary": read("--yf-brand-primary") || undefined,
      "--yf-brand-hover": read("--yf-brand-hover") || undefined,
      "--yf-brand-on-primary": read("--yf-brand-on-primary") || undefined,
      "--yf-semantic-error": read("--yf-semantic-error") || undefined,
      "--yf-semantic-success": read("--yf-semantic-success") || undefined,
      "--yf-semantic-warning": read("--yf-semantic-warning") || undefined,
    });
  }, [mode, resolvedMode]);

  const reduced = useReducedMotion();
  const antdConfig = useMemo(
    () => {
      const theme = buildAntdTheme(resolvedMode === "dark", tokens);
      return reduced ? { ...theme, token: { ...theme.token, motion: false } } : theme;
    },
    [resolvedMode, tokens, reduced],
  );

  const value = useMemo(() => ({ mode, resolvedMode, setMode }), [mode, resolvedMode]);

  return (
    <ThemeContext.Provider value={value}>
      <MotionConfig reducedMotion="user">
        <ConfigProvider theme={antdConfig}>{children}</ConfigProvider>
      </MotionConfig>
    </ThemeContext.Provider>
  );
}
