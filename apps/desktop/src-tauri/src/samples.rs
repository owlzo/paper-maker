//! The UI sends only a versioned paper ID, never a URL, library path or key.
use super::Result;
use reqwest::{Client, redirect::Policy};
use serde::Deserialize;
use std::time::Duration;
use tauri::ipc::Response;

const CATALOG: &str = include_str!("../../../../output/pdf/AI 论文/papers.json");
const LIMIT: usize = 24 * 1024 * 1024;

#[derive(Deserialize)]
struct Paper {
    arxiv: String,
}

fn source(id: &str) -> Result<String> {
    let papers: Vec<Paper> = serde_json::from_str(CATALOG).map_err(|_| "无法读取示例清单")?;
    if !papers.iter().any(|item| item.arxiv == id) {
        return Err("不在示例清单中".into());
    }
    Ok(format!("https://arxiv.org/pdf/{id}"))
}

fn validate(bytes: &[u8]) -> Result<()> {
    if !bytes.starts_with(b"%PDF-")
        || !bytes[bytes.len().saturating_sub(1024)..]
            .windows(5)
            .any(|v| v == b"%%EOF")
    {
        return Err("未收到完整 PDF".into());
    }
    Ok(())
}

async fn fetch(id: &str) -> Result<Vec<u8>> {
    let url = source(id)?;
    let client = Client::builder()
        .user_agent(concat!(
            "PaperMaker/",
            env!("CARGO_PKG_VERSION"),
            " (+https://github.com/wqlttt/paper-maker)"
        ))
        .https_only(true)
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(8))
        .read_timeout(Duration::from_secs(30))
        .timeout(Duration::from_secs(420))
        .build()
        .map_err(|_| "无法初始化下载")?;
    let mut response = client.get(url).send().await.map_err(|_| "无法连接 arXiv")?;
    if response.status() != reqwest::StatusCode::OK {
        return Err(format!("arXiv 返回 {}", response.status().as_u16()));
    }
    if response.content_length().is_some_and(|n| n > LIMIT as u64) {
        return Err("示例超过 24 MB".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "下载中断")? {
        if bytes.len() + chunk.len() > LIMIT {
            return Err("示例超过 24 MB".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    validate(&bytes)?;
    Ok(bytes)
}

#[tauri::command]
pub async fn sample_pdf(arxiv: String) -> Result<Response> {
    Ok(Response::new(fetch(&arxiv).await?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_versioned_examples_can_be_fetched() {
        let papers: Vec<Paper> = serde_json::from_str(CATALOG).unwrap();
        assert_eq!(papers.len(), 6);
        for paper in papers {
            assert_eq!(
                source(&paper.arxiv).unwrap(),
                format!("https://arxiv.org/pdf/{}", paper.arxiv)
            );
        }
        for id in [
            "",
            "1706.03762",
            "1706.03762v7?redirect=elsewhere",
            "https://example.org",
        ] {
            assert!(source(id).is_err());
        }
    }

    #[test]
    fn reject_html_and_partial_downloads() {
        assert!(validate(b"<html>bad response</html>").is_err());
        assert!(validate(b"%PDF-1.7\nstartxref\n42\n").is_err());
        assert!(validate(b"%PDF-1.7\nstartxref\n42\n%%EOF\n").is_ok());
    }

    #[test]
    #[ignore = "explicit network check against the six arXiv originals"]
    fn check_public_pdfs() {
        let mut errors = Vec::new();
        for paper in serde_json::from_str::<Vec<Paper>>(CATALOG).unwrap() {
            match tauri::async_runtime::block_on(fetch(&paper.arxiv)) {
                Ok(bytes) => println!("{} · {} bytes", paper.arxiv, bytes.len()),
                Err(message) => errors.push((paper.arxiv, message)),
            }
            std::thread::sleep(Duration::from_millis(3100));
        }
        assert!(errors.is_empty(), "{errors:?}");
    }
}
