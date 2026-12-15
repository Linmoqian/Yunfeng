// 嵌入式工作台的本地信号分析。
// Created on 2026-12-16
// @author: https://github.com/Linmoqian
// 基 2 蝶形运算。输入为最近完整块，最多 4096 个实数样本。
function transform(real:number[]) {
  const n=real.length,imag=new Float64Array(n);
  for(let i=1,j=0;i<n;i++) {
    let bit=n>>1;
    while(j&bit) {j^=bit;bit>>=1;}
    j^=bit;
    if(i<j) [real[i],real[j]]=[real[j],real[i]];
  }
  for(let width=2;width<=n;width*=2) {
    for(let k=0;k<width/2;k++) {
      const angle=-2*Math.PI*k/width,c=Math.cos(angle),s=Math.sin(angle);
      for(let i=k;i<n;i+=width) {
        const j=i+width/2;
        const r=real[j]*c-imag[j]*s,im=real[j]*s+imag[j]*c;
        real[j]=real[i]-r;
        imag[j]=imag[i]-im;
        real[i]+=r;
        imag[i]+=im;
      }
    }
  }
  return real.slice(0,n/2+1).map((x,i)=>Math.hypot(x,imag[i]));
}

/** 周期窗单边幅度谱，直流和奈奎斯特频点不翻倍，峰值统计排除直流。 */
export function spectrum(samples:number[],rate:number,window:string) {
  if(!Number.isFinite(rate) || rate<=0 || rate>1e9 || samples.length<8) return;
  const n=2**Math.floor(Math.log2(Math.min(samples.length,4096)));
  let gain=0;
  const block=samples.slice(-n);
  // 加窗前去除直流偏置，否则常量也会在相邻频点形成峰。
  const mean=block.every(v=>v===block[0])?block[0]:block.reduce((sum,v)=>sum+v,0)/n;
  const real=block.map((x,i)=>{
    const a=2*Math.PI*i/n;
    const w=window==="Hann"?0.5-0.5*Math.cos(a):window==="Hamming"?0.54-0.46*Math.cos(a):
      window==="Blackman"?0.42-0.5*Math.cos(a)+0.08*Math.cos(2*a):1;
    gain+=w;
    return (x-mean)*w;
  });
  const bins=transform(real).map((x,k)=>x*(k===0||k===n/2?1:2)/gain);
  const peak=bins.reduce((best,x,i)=>i && x>bins[best]?i:best,1);
  return {n,bins,hz:rate*peak/n,amplitude:bins[peak]};
}
