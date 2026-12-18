// 为综述提供可追溯的题录与简短证据，避免将完整用户指令发送给公共索引。
// Created on 2026-12-18
// @author: https://github.com/Linmoqian
import { providerSearch } from "./literature/providers.js";

interface ReviewSource { title: string; url: string; summary: string }

// 公开题录与人工核对的摘要要点，适用于病毒学史及公共卫生监测概述。
const virology: ReviewSource[] = [
  {
    title: "Beijerinck's work on tobacco mosaic virus: historical context and legacy",
    url: "https://pubmed.ncbi.nlm.nih.gov/10212948/",
    summary: "烟草花叶病的研究引发关于病毒本质的争论。1935年病毒颗粒被视为类似酶的蛋白质，1937年进一步被描述为核蛋白。概念与技术共同推动了认识变化。",
  },
  {
    title: "On the historical significance of Beijerinck and his contagium vivum fluidum for modern virology",
    url: "https://pubmed.ncbi.nlm.nih.gov/30003445/",
    summary: "历史研究将1898年贝杰林克的活性传染性流质学说与20世纪50年代形成的现代病毒概念区分开来，强调早期解释的历史语境。",
  },
  {
    title: "GISRS 70th anniversary",
    url: "https://www.who.int/news-room/questions-and-answers/item/gisrs-70th-anniversary-faq",
    summary: "世卫组织2022年回顾全球流感监测和应对系统。1952年有25个国家可报告数据，1973年起提出季节性疫苗组分建议，1998年起分别面向南北半球每年合计两次提出建议。",
  },
  {
    title: "Wastewater surveillance studies on pathogens and their use in public health decision-making: a scoping review",
    url: "https://doi.org/10.1016/j.scitotenv.2025.179982",
    summary: "2025年范围综述纳入974项污水监测研究，只有84项描述了公共卫生行动。研究覆盖多种病原体，未报告行动不等于未采取行动。",
  },
];

/** 仅检索用户明确标注的公开检索词。未指定查询时使用适配主题的核实资料，不向外发送目标。 */
export async function reviewSources(goal: string, signal: AbortSignal): Promise<ReviewSource[]> {
  signal.throwIfAborted();
  const query = goal.match(/公开检索词[：:]\s*([^。；;\r\n]{1,120})(?=[。；;\r\n]|$)/u)?.[1]?.trim();
  if (!query) return /病毒学|\bvirology\b/iu.test(goal) ? structuredClone(virology) : [];
  const results = await providerSearch("europepmc", query, signal, fetch);
  signal.throwIfAborted();
  const papers = results.filter(paper => paper.evidence === "abstract");
  return [...new Map(papers.map(paper => [paper.url, paper])).values()].slice(0, 5)
    .map(({ title, url, excerpt }) => ({ title, url, summary: excerpt.slice(0, 420) }));
}
