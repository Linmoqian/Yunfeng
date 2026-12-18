/* 生物学研究语言面板的位点切换与播放终止回归。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { BiologyLanguagePanel } from "../src/features/biology-language/BiologyLanguagePanel";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.stubGlobal("matchMedia", () => ({
  matches: true, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test("切换 DNA 编码链保留选中位点，逐步播放停在终止信号", async () => {
  vi.useFakeTimers();
  render(<BiologyLanguagePanel />);
  fireEvent.click(screen.getByRole("button", { name: "半胱氨酸 C" }));
  const detail = within(screen.getByRole("status"));
  expect(detail.getByText("碱基 7–9")).toBeTruthy();
  expect(screen.getByRole("region", { name: "L-半胱氨酸的三维结构" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "UGC，碱基 7 至 9" }).getAttribute("aria-pressed")).toBe("true");

  fireEvent.click(screen.getByText("DNA 编码链"));
  expect(screen.getByRole("button", { name: "TGC，碱基 7 至 9" }).getAttribute("aria-pressed")).toBe("true");
  expect(detail.getByText("碱基 7–9")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "播放翻译" }));
  await act(async () => { await vi.advanceTimersByTimeAsync(1200); });
  expect(detail.getByText("碱基 10–12")).toBeTruthy();
  await act(async () => { await vi.advanceTimersByTimeAsync(1200); });
  expect(screen.getByRole("button", { name: "停止翻译" }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.queryByRole("button", { name: "暂停翻译" })).toBeNull();
  expect(screen.queryByRole("region", { name: /的三维结构/ })).toBeNull();

  await act(async () => { await vi.advanceTimersByTimeAsync(2400); });
  expect(detail.getByText("碱基 13–15")).toBeTruthy();
});
