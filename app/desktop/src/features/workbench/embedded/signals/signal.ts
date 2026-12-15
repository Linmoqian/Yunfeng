// 嵌入式工作台的本地信号分析。
// Created on 2026-12-16
// @author: https://github.com/Linmoqian
/** 生成固定的一秒窗口，使用 1024 Hz 采样，双音的次频率为基频的五倍。 */
export function generate(shape:string,hz:number) {
  if(!Number.isFinite(hz) || hz<=0 || hz>=(shape==="双音"?102.4:512)) return [];
  return Array.from({length:1024},(_,i)=>{
    const phase=i*hz/1024%1,a=phase*2*Math.PI;
    switch(shape) {
      case "双音":return Math.sin(a)+0.5*Math.sin(5*a);
      case "方波":return phase<0.5?1:-1;
      case "三角波":return 1-4*Math.abs(phase-0.5);
      case "锯齿波":return 2*phase-1;
      default:return Math.sin(a);
    }
  });
}

/** 窗口内一阶 RC 滤波，初始状态为首点，不继承前一窗口或其他通道的值。 */
export function filter(samples:number[],mode:string,rate:number,cutoff:number) {
  if(mode==="直通") return samples;
  if(!(cutoff>0 && cutoff<rate/2 && rate<=1e9)) return [];
  const alpha=1-Math.exp(-2*Math.PI*cutoff/rate);
  let low=samples[0];
  return samples.map(v=>{
    low+=alpha*(v-low);
    return mode==="低通"?low:v-low;
  });
}
