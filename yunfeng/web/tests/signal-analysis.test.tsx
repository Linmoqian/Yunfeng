// 嵌入式工作台的本地信号分析。
// Created on 2026-12-16
// @author: https://github.com/Linmoqian
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Instruments } from "../src/features/workbench/embedded/Instruments";

afterEach(()=>{cleanup();vi.unstubAllGlobals();});
const source={taskId:"dev",nodeId:"local",memberId:"station"};
const text=(value:string)=>Buffer.from(value).toString("hex");

async function open(hex:string[],gap=0) {
  const user=userEvent.setup();
  const channel={id:"listen",resource:"console",baud:115200};
  const rows=hex.map((bytes,i)=>({seq:gap+i+1,timeUs:i*500,hex:bytes,text:""}));
  vi.stubGlobal("fetch",async(url:string)=>Response.json(url.endsWith("/uart")
    ? {...source,channels:[channel]}
    : {...source,...channel,rows,gap,cursor:gap+rows.length,disconnected:true}));
  render(<Instruments taskId="dev" source={source}/>);
  await user.click(await screen.findByRole("button",{name:/console/}));
  await user.click(screen.getByRole("button",{name:"信号分析"}));
  return user;
}

it("FireWater 跨批次拼帧，支持选择多通道并忽略未结束帧",async()=>{
  const user=await open([text("imu:1,2.5\r\nimu:-3,"),text("4e1\nimu:99,")]);
  await user.selectOptions(screen.getByLabelText("分析通道"),"imu · CH2");
  expect(screen.getByText("2 点")).toBeTruthy();
  expect(screen.getByLabelText("最新值").textContent).toBe("40");
  expect(screen.getByLabelText("最小值").textContent).toBe("2.5");
  expect(screen.getByRole("img",{name:"信号波形"})).toBeTruthy();
});

it("JustFloat 从缺批后重新找帧尾，丢弃残帧和非法浮点，不能跨断点连线",async()=>{
  const user=await open(["0000803f0000807f000000400000807f0000c07f0000807f0000","20c00000807f0000803f0000807f"],2);
  await user.selectOptions(screen.getByLabelText("输入协议"),"JustFloat");
  expect(screen.getByText("2 点")).toBeTruthy();
  expect(screen.getByLabelText("最小值").textContent).toBe("-2.5");
  expect(screen.getByText(/缺批或无效帧/)).toBeTruthy();
});

it("FFT 先确认均匀采样率，单位振幅正弦的单边谱峰值为 8 Hz",async()=>{
  const user=await open([text("0\n1\n0\n-1\n".repeat(8))]);
  expect(screen.queryByLabelText("频谱峰值")).toBeNull();
  expect(screen.queryByRole("combobox",{name:"窗函数"})).toBeNull();
  await user.click(screen.getByText("分析参数"));
  await user.type(screen.getByLabelText("采样率 Hz"),"32");
  expect(screen.getByLabelText("频谱峰值").textContent).toBe("8 Hz · 1");
  expect(screen.getByRole("img",{name:"幅度谱"})).toBeTruthy();
  await user.selectOptions(screen.getByLabelText("窗函数"),"Hann");
  expect(screen.getByLabelText("频谱峰值").textContent).toBe("8 Hz · 1");
});

it("离线发生器以明确的模拟标识生成双音波，低通抑制高频成分且不请求设备",async()=>{
  const user=userEvent.setup();
  const request=vi.fn();
  vi.stubGlobal("fetch",request);
  render(<Instruments taskId="dev"/>);
  await user.click(screen.getByRole("button",{name:"信号分析"}));
  await user.selectOptions(screen.getByLabelText("模拟波形"),"双音");
  expect(screen.getByText("模拟数据")).toBeTruthy();
  expect(screen.getByLabelText("频谱峰值").textContent).toBe("32 Hz · 1");
  expect(Number(screen.getByLabelText("有效值").textContent)).toBeCloseTo(0.79057,4);
  await user.click(screen.getByText("分析参数"));
  await user.selectOptions(screen.getByLabelText("信号处理"),"低通");
  expect(Number(screen.getByLabelText("有效值").textContent)).toBeLessThan(0.7);
  expect(screen.getByLabelText("频谱峰值").textContent).toMatch(/^32 Hz/);
  expect(request).not.toHaveBeenCalled();
});

it("DBC 同号不同格式独立选择，证据回放仅读取选中的原始通道",async()=>{
  const user=userEvent.setup();
  const item={...source,id:"saved",resource:"bus",operation:"frames",label:"关节反馈",kind:"clip",digest:"a".repeat(64),from:1,to:2};
  const rows=[false,true].map((extended,i)=>({seq:i+1,timeUs:i*200,hex:"0100",text:"",frame:{
    canId:291,extended,dbc:{signals:[{name:"Rate",unit:"rpm",value:i?12:-3}]}}}));
  vi.stubGlobal("fetch",async(url:string)=>Response.json(url.endsWith("/saved")?{...item,rows,decoder:"can-v1"}:{items:[item]}));
  render(<Instruments taskId="dev"/>);
  await user.click(screen.getByRole("button",{name:"证据"}));
  await user.click(await screen.findByRole("button",{name:"关节反馈"}));
  await user.click(await screen.findByRole("button",{name:"分析回放"}));
  expect(screen.getByLabelText("最新值").textContent).toBe("-3");
  await user.selectOptions(screen.getByLabelText("分析通道"),"EXT 0x123 · Rate rpm");
  expect(screen.getByLabelText("最新值").textContent).toBe("12");
  expect(screen.queryByText("模拟数据")).toBeNull();
});

it("上升沿触发冻结窗口，游标可定位采样点，解除后恢复观察",async()=>{
  const user=await open([text("-1\n-2\n1\n3\n-1\n2\n")]);
  await user.click(screen.getByRole("button",{name:"等待上升沿"}));
  expect(screen.getByText("触发于第 3 点")).toBeTruthy();
  const cursor=screen.getByRole("slider",{name:"测量游标"});
  expect(screen.getByLabelText("游标读数").textContent).toBe("#3 · 1");
  cursor.focus();
  await user.keyboard("{ArrowRight}");
  expect(screen.getByLabelText("游标读数").textContent).toBe("#4 · 3");
  await user.click(screen.getByRole("button",{name:"继续观察"}));
  expect(screen.queryByText("触发于第 3 点")).toBeNull();
});

it("校准后同时查看原值和处理值，CSV 只包含分析窗口的编号和数值",async()=>{
  const user=await open([text("0\n2\n4\n")]);
  await user.click(screen.getByText("分析参数"));
  const gain=screen.getByLabelText("增益");
  await user.clear(gain);
  await user.type(gain,"2");
  const bias=screen.getByLabelText("偏置");
  await user.clear(bias);
  await user.type(bias,"-1");
  expect(screen.getByLabelText("最新值").textContent).toBe("7");
  const link=screen.getByRole("link",{name:"导出 CSV"});
  expect(decodeURIComponent(link.getAttribute("href")??"")).toContain("sample,raw,value\r\n1,0,-1\r\n2,2,3\r\n3,4,7");
});

it("恒定传感器读数加窗后不产生虚假的交流峰",async()=>{
  const user=await open([text("42\n".repeat(32))]);
  await user.click(screen.getByText("分析参数"));
  await user.type(screen.getByLabelText("采样率 Hz"),"32");
  await user.selectOptions(screen.getByLabelText("窗函数"),"Blackman");
  expect(screen.queryByLabelText("频谱峰值")).toBeNull();
  expect(screen.getByText("无交流峰")).toBeTruthy();
  expect(screen.getByLabelText("有效值").textContent).toBe("42");
});

it("断开的通道明确标记缓存，切到另一任务清除冻结和采样参数",async()=>{
  const user=userEvent.setup();
  const channel={id:"a",resource:"imu",baud:115200};
  vi.stubGlobal("fetch",async(url:string)=>Response.json(url.endsWith("/uart")?{...source,channels:[channel]}:
    {...source,...channel,rows:[{seq:1,timeUs:100,text:"",hex:text("87\n")}],gap:0,cursor:1,disconnected:true}));
  const view=render(<Instruments taskId="dev" source={source}/>);
  await user.click(await screen.findByRole("button",{name:/imu/}));
  await user.click(screen.getByRole("button",{name:"信号分析"}));
  expect(await screen.findByText(/通道已断开/)).toBeTruthy();
  await user.click(screen.getByRole("button",{name:"冻结"}));
  view.rerender(<Instruments taskId="other"/>);
  expect(screen.queryByText("已冻结")).toBeNull();
  expect(screen.getByText("模拟数据")).toBeTruthy();
  expect(screen.getByLabelText("最新值").textContent).not.toBe("87");
});
