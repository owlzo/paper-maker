//! On-demand, read-only access to the user's running Zotero client.
//! No Web API tokens, profile discovery, database locks or redirects.
use super::Result;
use reqwest::{Client, Url};
use serde_json::{Value, json};
use std::{fs::File, io::Read, path::PathBuf, time::Duration};
use tauri::ipc::Response;

const BASE: &str = "http://127.0.0.1:23119/api/users/0/";
const PDF_LIMIT: usize = 100 * 1024 * 1024;

fn key(value: &str) -> Result<&str> {
    if value.len() != 8
        || !value
            .bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
    {
        return Err("无效的 Zotero 条目编号".into());
    }
    Ok(value)
}

fn endpoint(resource: &str, collection: &str, start: u32) -> Result<String> {
    let path = match resource {
        "collections" if collection.is_empty() => "collections".to_owned(),
        "items" if collection.is_empty() => "items".to_owned(),
        "items" => format!("collections/{}/items", key(collection)?),
        "annotations" => {
            let keys: Vec<_> = collection.split(',').collect();
            if keys.len() > 50 || keys.iter().any(|v| key(v).is_err()) {
                return Err("无效的 Zotero 附件列表".into());
            }
            return Ok(format!(
                "items?itemType=annotation&itemKey={collection}&format=json&start={start}&limit=100"
            ));
        }
        _ => return Err("不支持此 Zotero 操作".into()),
    };
    Ok(format!("{path}?format=json&start={start}&limit=100"))
}

fn client() -> Result<Client> {
    Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "无法初始化本机连接".into())
}

async fn read_local(url: &str, limit: usize) -> Result<(Vec<u8>, Option<u64>)> {
    let mut response = client()?
        .get(url)
        .header("Zotero-API-Version", "3")
        .send()
        .await
        .map_err(|_| "未连接到 Zotero。请先打开此电脑上的 Zotero，再试一次。")?;
    match response.status().as_u16() {
        200 => (),
        403 => return Err("Zotero 未允许本机访问。请在 Zotero 的设置 → 高级，允许本机其他应用程序与 Zotero 通信。".into()),
        404 => return Err("Zotero 中找不到此集合或附件，请重新读取。".into()),
        code => return Err(format!("Zotero 本机接口返回 HTTP {code}")),
    }
    let total = response
        .headers()
        .get("total-results")
        .and_then(|h| h.to_str().ok()?.parse().ok());
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "读取 Zotero 数据中断")? {
        if bytes.len() + chunk.len() > limit {
            return Err("单次返回数据过大，请选择更小的集合".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok((bytes, total))
}

#[tauri::command]
pub async fn zotero_page(resource: String, collection: String, start: u32) -> Result<Value> {
    let path = endpoint(&resource, &collection, start)?;
    let (bytes, total) = read_local(&format!("{BASE}{path}"), 24 * 1024 * 1024).await?;
    let items: Vec<Value> =
        serde_json::from_slice(&bytes).map_err(|_| "Zotero 返回的题录格式不正确")?;
    Ok(json!({ "items":items, "total": total }))
}

fn pdf_path(raw: &str) -> Result<PathBuf> {
    let invalid = "附件须为本机已下载的 PDF";
    let raw = raw.trim();
    if !raw.starts_with("file:///") || raw.starts_with("file:////") || raw.contains('\\') {
        return Err(invalid.into());
    }
    let url = Url::parse(raw).map_err(|_| invalid)?;
    if url.scheme() != "file"
        || url.path().starts_with("//")
        || url.host_str().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(invalid.into());
    }
    let path = url.to_file_path().map_err(|_| invalid)?;
    if !path.is_absolute()
        || path.to_string_lossy().replace('\\', "/").starts_with("//")
        || !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("pdf"))
    {
        return Err(invalid.into());
    }
    Ok(path)
}

fn pdf_bytes(path: PathBuf) -> Result<Vec<u8>> {
    let file = File::open(path).map_err(|_| "无法打开附件，请先在 Zotero 中下载全文")?;
    let info = file.metadata().map_err(|_| "无法读取附件信息")?;
    if !info.is_file() || info.len() > PDF_LIMIT as u64 {
        return Err("附件不是普通文件或超过 100 MB".into());
    }
    let mut bytes = Vec::new();
    file.take(PDF_LIMIT as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "无法读取附件")?;
    if bytes.len() > PDF_LIMIT
        || !bytes[..bytes.len().min(1024)]
            .windows(5)
            .any(|s| s == b"%PDF-")
    {
        return Err("附件超过上限或格式不是 PDF".into());
    }
    Ok(bytes)
}

// Paths are never supplied by the webview or files imported from other tools.
#[tauri::command]
pub async fn zotero_pdf(item_key: String) -> Result<Response> {
    let k = key(&item_key)?;
    let (bytes, _) = read_local(&format!("{BASE}items/{k}/file/view/url"), 32 * 1024).await?;
    let path = pdf_path(std::str::from_utf8(&bytes).map_err(|_| "附件路径编码无法识别")?)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || pdf_bytes(path))
        .await
        .map_err(|_| "读取附件失败")??;
    Ok(Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_known_read_endpoints() {
        assert_eq!(
            endpoint("items", "AB12CD34", 200).unwrap(),
            "collections/AB12CD34/items?format=json&start=200&limit=100"
        );
        assert_eq!(
            endpoint("annotations", "AB12CD34,XYZ12345", 0).unwrap(),
            "items?itemType=annotation&itemKey=AB12CD34,XYZ12345&format=json&start=0&limit=100"
        );
        assert!(endpoint("annotations", "AB12CD34&itemType=book", 0).is_err());
        assert!(endpoint("annotations", &["AB12CD34"; 51].join(","), 0).is_err());
        assert!(endpoint("../", "", 0).is_err());
        assert!(endpoint("collections", "AB12CD34", 0).is_err());
        for s in ["../items", "test?123", "ABCDEFGH/X", "00"] {
            assert!(key(s).is_err());
        }
    }
    // This fixture never contacts Zotero. It only binds an ephemeral loopback
    // port and lets the real HTTP client read controlled HTTP responses.
    #[test]
    #[ignore = "requires temporary loopback permission"]
    fn loopback_transport_is_limited_and_read_only() {
        use std::io::{BufRead, BufReader, Write};
        use std::net::TcpListener;
        use std::thread;
        fn reply(
            status: &'static str,
            headers: &'static str,
            body: &'static str,
            limit: usize,
        ) -> Result<(Vec<u8>, Option<u64>)> {
            let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
            let url = format!(
                "http://{}/api/users/0/items",
                listener.local_addr().unwrap()
            );
            let server = thread::spawn(move || {
                let (mut conn, _) = listener.accept().unwrap();
                let mut lines = BufReader::new(&conn).lines().map(|s| s.unwrap());
                assert_eq!(lines.next().unwrap(), "GET /api/users/0/items HTTP/1.1");
                let request_headers = lines
                    .take_while(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join("\n")
                    .to_lowercase();
                assert!(request_headers.contains("zotero-api-version: 3"));
                assert!(!request_headers.contains("authorization:"));
                write!(&mut conn,"HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n{headers}\r\n{body}",body.len()).unwrap();
            });
            let result = tauri::async_runtime::block_on(read_local(&url, limit));
            server.join().unwrap();
            result
        }
        assert_eq!(
            reply("200 OK", "Total-Results: 123\r\n", "[]", 2).unwrap(),
            (b"[]".to_vec(), Some(123))
        );
        assert!(
            reply("403 Forbidden", "", "", 8)
                .unwrap_err()
                .contains("设置")
        );
        assert!(
            reply("302 Found", "Location: /unexpected\r\n", "", 8)
                .unwrap_err()
                .contains("302")
        );
        assert!(reply("200 OK", "", "[{}]", 3).unwrap_err().contains("过大"));
    }

    #[test]
    fn pdf_is_local_with_header() {
        for s in [
            "file://example.org/a.pdf",
            "file:////example.org/a.pdf",
            "https://example.org/file.pdf",
            "file:///a.sqlite",
            "file:///a.pdf?b",
        ] {
            assert!(pdf_path(s).is_err(), "{s}");
        }
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("论文 A.PDF");
        let url = Url::from_file_path(&path).unwrap();
        assert_eq!(pdf_path(url.as_str()).unwrap(), path);
        std::fs::write(&path, b"not a PDF").unwrap();
        assert!(pdf_bytes(path.clone()).is_err());
        std::fs::write(&path, b"%PDF-1.7\n").unwrap();
        assert_eq!(pdf_bytes(path).unwrap(), b"%PDF-1.7\n");
    }
}
