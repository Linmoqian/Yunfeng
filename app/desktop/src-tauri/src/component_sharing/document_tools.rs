//! 本机论文格式转换，校验来源并返回可追溯的 Markdown。
//! Created on 2026-11-30
//! @author: https://github.com/Linmoqian
use super::{
    assets,
    model::{error, Error},
    pdf,
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Cursor, Read},
    path::Path,
    process::Command,
    time::{Duration, Instant},
};

const MAX_TEXT: usize = 64 * 1024;
const MAX_DOCX_CONTENT: u64 = 80 * 1024 * 1024;
const DOCX_MAX_ENTRIES: usize = 2_000;
const DEADLINE: Duration = Duration::from_secs(90);

enum Source {
    Pdf(Vec<u8>),
    Docx(Vec<u8>),
}

impl Source {
    fn from_input(path: &Path, id: Option<String>, bytes: Option<Vec<u8>>) -> Result<Self, Error> {
        match (id, bytes) {
            (Some(id), None) => {
                let (mime, bytes) = assets::read_registered(path, &id)?;
                if mime != "application/pdf" {
                    return Err(error("CONVERSION_INVALID", "请选择已导入的 PDF 文献"));
                }
                Ok(Self::Pdf(bytes))
            }
            (None, Some(bytes)) => {
                validate_docx(&bytes)?;
                Ok(Self::Docx(bytes))
            }
            _ => Err(error("CONVERSION_INVALID", "请选择一份 PDF 或 Word 文献")),
        }
    }

    fn prepare(self, directory: &Path) -> Result<(&'static str, String, Command), Error> {
        let (name, engine, bytes, mut command) = match self {
            Self::Pdf(bytes) => {
                let mut command = Command::new(
                    pdf::resolve_program(
                        "YUNFENG_MINERU_BIN",
                        "mineru-kit",
                        "未找到本机 mineru-kit，请配置 MinerU 4.x 与本机模型",
                    )
                    .map_err(conversion_error)?,
                );
                mineru_arguments(&mut command);
                ("source.pdf", "mineru", bytes, command)
            }
            Self::Docx(bytes) => {
                let mut command = Command::new(
                    pdf::program("YUNFENG_PANDOC_BIN", "pandoc").map_err(conversion_error)?,
                );
                command.args([
                    "--sandbox",
                    "--from=docx",
                    "--to=markdown-raw_html-raw_tex",
                    "--wrap=none",
                    "source.docx",
                    "--output=converted.md",
                ]);
                ("source.docx", "pandoc", bytes, command)
            }
        };
        let digest = format!("{:x}", Sha256::digest(&bytes));
        fs::write(directory.join(name), bytes)
            .map_err(|_| error("CONVERSION_FAILED", "无法准备文献转换输入"))?;
        command.current_dir(directory);
        Ok((engine, digest, command))
    }
}

pub(super) fn convert(
    path: &Path,
    id: Option<String>,
    bytes: Option<Vec<u8>>,
) -> Result<Value, Error> {
    let source = Source::from_input(path, id, bytes)?;
    let dir =
        tempfile::tempdir().map_err(|_| error("CONVERSION_FAILED", "无法创建文献转换目录"))?;
    let (engine, source_sha256, mut command) = source.prepare(dir.path())?;
    pdf::run(&mut command, dir.path(), Instant::now() + DEADLINE).map_err(conversion_error)?;
    let (markdown, output_sha256) = read_markdown(&dir.path().join("converted.md"))?;
    Ok(json!({
        "markdown": markdown,
        "engine": engine,
        "sourceSha256": source_sha256,
        "outputSha256": output_sha256,
    }))
}

fn mineru_arguments(command: &mut Command) {
    // Stateless MinerU accepts an explicit API URL. Keep this path on the local worker.
    command
        .args([
            "parse",
            "source.pdf",
            "-o",
            "converted.md",
            "--tier",
            "standard",
            "--format",
            "markdown",
        ])
        .env("MINERU_MODEL_SOURCE", "local")
        .env("MINERU_TELEMETRY_DISABLED", "1")
        .env("HF_HUB_OFFLINE", "1")
        .env("TRANSFORMERS_OFFLINE", "1")
        .env_remove("MINERU_API_URL")
        .env_remove("MINERU_API_KEY");
}

fn validate_docx(bytes: &[u8]) -> Result<(), Error> {
    let invalid = || error("CONVERSION_INVALID", "请选择不超过 20 MiB 的 DOCX 文献");
    if bytes.is_empty() || bytes.len() > assets::MAX_BYTES {
        return Err(invalid());
    }
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| invalid())?;
    if archive.len() > DOCX_MAX_ENTRIES
        || archive.by_name("[Content_Types].xml").is_err()
        || archive.by_name("word/document.xml").is_err()
    {
        return Err(invalid());
    }
    let mut total = 0_u64;
    for index in 0..archive.len() {
        let file = archive.by_index_raw(index).map_err(|_| invalid())?;
        total = total.saturating_add(file.size());
        if total > MAX_DOCX_CONTENT {
            return Err(error("CONVERSION_LIMIT", "DOCX 解包大小超过 80 MiB"));
        }
    }
    Ok(())
}

fn read_markdown(path: &Path) -> Result<(String, String), Error> {
    let invalid = || error("CONVERSION_FAILED", "转换器未生成有效的 UTF-8 Markdown");
    if !fs::symlink_metadata(path).map_err(|_| invalid())?.is_file() {
        return Err(invalid());
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .map_err(|_| invalid())?
        .take((MAX_TEXT + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| invalid())?;
    if bytes.len() > MAX_TEXT {
        return Err(error("CONVERSION_LIMIT", "转换后的全文超过 64 KiB"));
    }
    let digest = format!("{:x}", Sha256::digest(&bytes));
    let text = String::from_utf8(bytes).map_err(|_| invalid())?;
    if text.trim().is_empty() || text.contains('\0') {
        return Err(invalid());
    }
    Ok((text, digest))
}

fn conversion_error(reason: Error) -> Error {
    match reason.code {
        "EXPORT_UNAVAILABLE" => error("CONVERSION_UNAVAILABLE", reason.message),
        "EXPORT_TIMEOUT" => error("CONVERSION_TIMEOUT", "文献转换超过 90 秒，已停止"),
        _ => error("CONVERSION_FAILED", "文献转换失败，请检查格式和本机模型"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn conversion_uses_fixed_mineru_local_arguments_and_rejects_invalid_input() {
        let mut process = Command::new("mineru-kit");
        mineru_arguments(&mut process);
        assert_eq!(
            process.get_args().collect::<Vec<_>>(),
            [
                "parse",
                "source.pdf",
                "-o",
                "converted.md",
                "--tier",
                "standard",
                "--format",
                "markdown"
            ]
        );
        assert_eq!(
            process
                .get_envs()
                .find(|(key, _)| *key == "MINERU_API_URL")
                .unwrap()
                .1,
            None
        );
        assert_eq!(
            validate_docx(b"PDF").unwrap_err().code,
            "CONVERSION_INVALID"
        );
        assert_eq!(
            convert(Path::new("unused"), Some("id".into()), Some(Vec::new()))
                .unwrap_err()
                .code,
            "CONVERSION_INVALID"
        );
    }

    #[test]
    #[ignore = "需要本机 Pandoc"]
    fn native_pandoc_converts_docx_to_checked_markdown() {
        let directory = tempfile::tempdir().unwrap();
        let fixture = directory.path();
        fs::write(fixture.join("test.md"), "# 实验对照\n\n可重复试验。").unwrap();
        let mut process = Command::new(pdf::program("YUNFENG_PANDOC_BIN", "pandoc").unwrap());
        process.args(["test.md", "--output=test.docx"]);
        pdf::run(&mut process, fixture, Instant::now() + DEADLINE).unwrap();
        let input = fs::read(fixture.join("test.docx")).unwrap();
        let source = format!("{:x}", Sha256::digest(&input));
        let result = convert(&fixture.join("unused-db"), None, Some(input)).unwrap();
        let markdown = result["markdown"].as_str().unwrap();
        assert!(markdown.contains("实验对照") && markdown.contains("可重复试验。"));
        assert_eq!(result["engine"], "pandoc");
        assert_eq!(result["sourceSha256"], source);
        assert_eq!(
            result["outputSha256"],
            format!("{:x}", Sha256::digest(markdown))
        );
    }
}
