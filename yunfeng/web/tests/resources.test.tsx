/* 从资源公开入口验证筛选、查找和移除。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { expect, test } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { SharedUtility } from "../src/features/workbench/components/SharedUtility";

test("拖入文件后分类和搜索联动，移除只影响所选行", () => {
  render(<SharedUtility component="resources" />);
  const files = ["实验.csv", "曲线.PNG", "记录.mp4"].map(name => new File(["abc"], name));
  fireEvent.drop(screen.getByRole("region", { name: "资源清单" }), { dataTransfer: { files } });
  fireEvent.click(screen.getByRole("button", { name: "图片" }));
  expect(screen.queryByText("实验.csv")).toBeNull();
  expect(screen.getByText("曲线.PNG")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "全部" }));
  fireEvent.change(screen.getByRole("textbox", { name: "搜索资源" }), { target: { value: "PNG" } });
  fireEvent.click(screen.getByRole("button", { name: "移除曲线.PNG" }));
  fireEvent.click(screen.getByRole("button", { name: "清空搜索" }));
  expect(screen.queryByText("曲线.PNG")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "结果" }));
  expect(screen.getByText("实验.csv")).toBeTruthy();
  expect(screen.queryByText("记录.mp4")).toBeNull();
});
