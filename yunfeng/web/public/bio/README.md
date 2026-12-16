# 离线观察样例

2026-12-15 获取。samples.json 选取 UniProt A6BM07、Q9SXZ2、P0C512、P69905、P01942 的序列和注释，source.checksum 为原响应的 SHA-256。两种植物另保留 Ensembl 的指定转录本、参考组装、基因区域及邻近基因，邻近记录只覆盖查询窗口。

- [UniProt](https://www.uniprot.org/) 和 [AlphaFold DB](https://alphafold.ebi.ac.uk/) 数据按 CC BY 4.0 标注来源。预测结构为 AlphaFold DB v6 的单体 PDB。
- [Ensembl Plants](https://plants.ensembl.org/) 的 GLYMA_16G175600 与 AT1G65480，转录本分别为 KRH08805 和 AT1G65480.1。
- [RCSB PDB 1WKP](https://www.rcsb.org/structure/1WKP) 提供实验对照。1wkp.json 来自 [PDBe SIFTS](https://www.ebi.ac.uk/pdbe/api/mappings/uniprot/1wkp)。结构联动读取 mmCIF，PDB 用于温度因子反例。
