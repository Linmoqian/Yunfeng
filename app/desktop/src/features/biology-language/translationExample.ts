/* 生物学研究语言的固定翻译示例与位点语义。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
export type SequenceNotation = "rna" | "dna";

type RnaBase = "A" | "C" | "G" | "U";
type DnaBase = "A" | "C" | "G" | "T";

export interface TranslationStep {
  readonly triplet: `${RnaBase}${RnaBase}${RnaBase}`;
  readonly range: readonly [from: number, through: number];
  readonly translation:
    | { readonly kind: "residue"; readonly symbol: string; readonly name: string; readonly abbreviation: string }
    | { readonly kind: "stop" };
}

export const GENETIC_CODE_REFERENCE = "https://www.ncbi.nlm.nih.gov/Taxonomy/Utils/wprintgc.cgi#SG1";

export const TRANSLATION_EXAMPLE: readonly TranslationStep[] = [
  { triplet: "AUG", range: [1, 3], translation: { kind: "residue", symbol: "M", name: "甲硫氨酸", abbreviation: "Met" } },
  { triplet: "GCU", range: [4, 6], translation: { kind: "residue", symbol: "A", name: "丙氨酸", abbreviation: "Ala" } },
  { triplet: "UGC", range: [7, 9], translation: { kind: "residue", symbol: "C", name: "半胱氨酸", abbreviation: "Cys" } },
  { triplet: "GAA", range: [10, 12], translation: { kind: "residue", symbol: "E", name: "谷氨酸", abbreviation: "Glu" } },
  { triplet: "UAA", range: [13, 15], translation: { kind: "stop" } },
];

export function displayTriplet(triplet: TranslationStep["triplet"], notation: SequenceNotation):
  TranslationStep["triplet"] | `${DnaBase}${DnaBase}${DnaBase}` {
  // 两行指向同一示例位点。DNA 视图展示对应的编码链 5′→3′ 记法。
  return notation === "rna" ? triplet : triplet.replaceAll("U", "T") as `${DnaBase}${DnaBase}${DnaBase}`;
}
