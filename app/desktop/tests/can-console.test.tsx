/* 在任务仪表中区分同标识符的帧格式，保留设备时间和错误。
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Instruments } from "../src/features/workbench/embedded/Instruments";

afterEach(()=>{cleanup();vi.unstubAllGlobals();});
async function openCan() {
  const user=userEvent.setup();
  const source={taskId:"dev",nodeId:"local",memberId:"station"};
  const rows=[false,true].map((extended,i)=>({seq:i+1,timeUs:200+i,text:"",hex:i?"0100":"feff",
    frame:{extended,canId:291,dlc:2,deviceUs:101+i,rtr:false,dbc:{source:"motor.dbc",version:"bench",digest:"a".repeat(64),...(extended?{reason:"UNKNOWN_FRAME"}:{signals:[{name:"Rate",value:-1,unit:"rpm"}]})}}}));
  vi.stubGlobal("fetch",async(url:string)=>Response.json(url.endsWith("/uart")
    ? {...source,channels:[{id:"listen",kind:"can",resource:"bus",baud:500000}]}
    : {...source,id:"listen",resource:"bus",kind:"can",cursor:2,gap:0,rows,disconnected:true,error:"CAN_BUS_OFF"}));
  render(<Instruments source={source} taskId="dev"/>);
  await user.click(screen.getByRole("button",{name:"CAN"}));
  await user.click(await screen.findByRole("button",{name:/bus/}));
  return user;
}

it("相同 ID 按标准和扩展帧分别过滤，保留原字节、设备时标和总线错误",async()=>{
  const user=await openCan();
  expect(await screen.findByText(/标准.*0x123.*FE FF.*101 µs/)).toBeTruthy();
  expect(screen.getByText(/扩展.*0x123.*01 00.*102 µs/)).toBeTruthy();
  expect(screen.getByText(/Rate.*-1 rpm/)).toBeTruthy();
  expect(screen.getByText(/motor.dbc.*bench/)).toBeTruthy();
  await user.selectOptions(screen.getByLabelText("帧格式"),"extended");
  expect(screen.queryByText(/标准.*0x123/)).toBeNull();
  await user.type(screen.getByLabelText("过滤 CAN 标识符"),"124");
  expect(screen.queryByText(/扩展.*0x123/)).toBeNull();
  expect(screen.getByText(/CAN_BUS_OFF/)).toBeTruthy();
});
