//! User-initiated PDF parsing through MinerU Cloud API v4 or a local/self-hosted
//! MinerU FastAPI service. Local files are read strictly by SQLite blob ID.
mod cloud;
pub(crate) use cloud::cloud_token;

use crate::{Result, database, local_model, model_key};
use reqwest::{Client, Url, redirect::Policy};
use serde::Serialize;
use serde_json::json;
use std::{
    collections::HashMap,
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};
use tauri::ipc::{Channel, Response};

const MAX_PDF: usize = 100 * 1024 * 1024;
const MAX_RESULT: usize = 64 * 1024 * 1024;
const POLL_TIMEOUT: Duration = Duration::from_secs(15 * 60);

static ACTIVE_TASKS: LazyLock<Mutex<HashMap<String, tokio::task::AbortHandle>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

struct TaskGuard(String);

impl Drop for TaskGuard {
    fn drop(&mut self) {
        if let Ok(mut tasks) = ACTIVE_TASKS.lock()
            && let Some(handle) = tasks.remove(&self.0)
        {
            handle.abort();
        }
    }
}

// Abort the actual I/O future, including a stalled upload, poll, or local
// service call. Merely checking a flag can strand the queue for ten minutes.
async fn cancellable<T: Send + 'static>(
    id: String,
    future: impl Future<Output = Result<T>> + Send + 'static,
) -> Result<T> {
    let task = {
        let mut tasks = ACTIVE_TASKS.lock().map_err(|_| "无法启动解析任务")?;
        if tasks.contains_key(&id) {
            return Err("该解析任务已启动".into());
        }
        let task = tauri::async_runtime::spawn(future);
        tasks.insert(id.clone(), task.inner().abort_handle());
        task
    };
    let _guard = TaskGuard(id);
    task.await.map_err(|_| "已取消 MinerU 解析".to_string())?
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MinerUProgress {
    pub stage: String,
    pub message: String,
    pub extracted_pages: Option<u64>,
    pub total_pages: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub batch_id: Option<String>,
}

fn emit_progress(
    channel: &Channel<MinerUProgress>,
    stage: &str,
    message: impl Into<String>,
    extracted_pages: Option<u64>,
    total_pages: Option<u64>,
) {
    let _ = channel.send(MinerUProgress {
        stage: stage.into(),
        message: message.into(),
        extracted_pages,
        total_pages,
        batch_id: None,
    });
}

pub fn mineru_endpoint(base: &str, provider: &str) -> Result<Url> {
    let mut url = Url::parse(base.trim()).map_err(|_| "请填写完整的 MinerU 服务地址")?;
    let is_local = local_model(&url);
    if !(url.scheme() == "https" || (is_local && url.scheme() == "http"))
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("请使用 HTTPS 或 localhost 本地地址，不要在地址中包含密钥或参数".into());
    }
    let path = url.path().trim_end_matches('/');
    match provider {
        "cloud" => {
            // The documentation and token console are web pages, not API prefixes.
            if url.host_str() == Some("mineru.net")
                && matches!(path, "/apiManage" | "/apiManage/docs" | "/apiManage/token")
            {
                url.set_path("/api/v4");
                return Ok(url);
            }
            let trimmed = path
                .strip_suffix("/api/v4/file-urls/batch")
                .or_else(|| path.strip_suffix("/api/v4/extract/task"))
                .or_else(|| path.strip_suffix("/api/v4"))
                .unwrap_or(path);
            url.set_path(&format!("{trimmed}/api/v4"));
            Ok(url)
        }
        "local" => {
            let trimmed = path.strip_suffix("/file_parse").unwrap_or(path);
            url.set_path(&format!("{trimmed}/file_parse"));
            Ok(url)
        }
        _ => Err("不支持的 MinerU 服务类型".into()),
    }
}

fn build_client(url: &Url, timeout: Duration) -> Result<Client> {
    let mut builder = Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(timeout)
        .redirect(Policy::none());
    if local_model(url) {
        builder = builder.no_proxy();
    }
    builder.build().map_err(|_| "无法初始化网络客户端".into())
}

fn sanitize_filename(name: &str) -> String {
    let clean: String = name
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '/' | '\\' | '"' | '\r' | '\n'))
        .take(120)
        .collect();
    let trimmed = clean.trim();
    if trimmed.is_empty() {
        "paper.pdf".into()
    } else if trimmed.to_ascii_lowercase().ends_with(".pdf") {
        trimmed.into()
    } else {
        format!("{trimmed}.pdf")
    }
}

fn read_pdf_blob(app: &tauri::AppHandle, blob_id: &str) -> Result<Vec<u8>> {
    let bytes: Vec<u8> = database(app)?
        .query_row(
            "SELECT content FROM library_files WHERE id=?1 UNION ALL SELECT content FROM items WHERE id=?1 LIMIT 1",
            [blob_id],
            |row| row.get(0),
        )
        .map_err(|_| "找不到该文献的本地 PDF 文件")?;
    if bytes.is_empty()
        || bytes.len() > MAX_PDF
        || !bytes[..bytes.len().min(1024)]
            .windows(5)
            .any(|s| s == b"%PDF-")
    {
        return Err("本地文件不是有效的 PDF 或超过 100 MB 上限".into());
    }
    Ok(bytes)
}

async fn read_limited(mut response: reqwest::Response, limit: usize) -> Result<Vec<u8>> {
    let too_large = || format!("MinerU 返回的数据超过 {} MB 上限", limit / 1024 / 1024);
    if response.content_length().is_some_and(|n| n > limit as u64) {
        return Err(too_large());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "下载 MinerU 结果中断")? {
        if bytes.len() + chunk.len() > limit {
            return Err(too_large());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

fn validate_external_https(raw: &str) -> Result<Url> {
    let url = Url::parse(raw.trim()).map_err(|_| "MinerU 返回了无效的传输地址")?;
    if !(url.scheme() == "https" || (local_model(&url) && url.scheme() == "http")) {
        return Err("拒绝访问非 HTTPS 的外部传输地址".into());
    }
    Ok(url)
}

pub fn build_multipart(
    field_name: &str,
    filename: &str,
    pdf: &[u8],
    fields: &[(&str, &str)],
) -> (String, Vec<u8>) {
    let boundary = "----PaperMakerMinerUBoundary9f3a7c2e";
    let mut body = Vec::with_capacity(pdf.len() + 1024);
    for (k, v) in fields {
        body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
        body.extend_from_slice(format!("Content-Disposition: form-data; name=\"{k}\"\r\n\r\n").as_bytes());
        body.extend_from_slice(v.as_bytes());
        body.extend_from_slice(b"\r\n");
    }
    body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
    body.extend_from_slice(
        format!(
            "Content-Disposition: form-data; name=\"{field_name}\"; filename=\"{filename}\"\r\nContent-Type: application/pdf\r\n\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(pdf);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    (format!("multipart/form-data; boundary={boundary}"), body)
}

struct ParseOptions {
    model_version: String,
    language: String,
    enable_formula: bool,
    enable_table: bool,
    is_ocr: bool,
}

fn valid_batch_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 160
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

async fn parse_cloud(
    base: &Url,
    key: &str,
    opts: &ParseOptions,
    filename: &str,
    pdf: Vec<u8>,
    channel: &Channel<MinerUProgress>,
) -> Result<Vec<u8>> {
    let client = cloud::Api::new(base, key, Duration::from_secs(120))?;
    emit_progress(
        channel,
        "uploading",
        "正在申请 MinerU 云端上传地址…",
        None,
        None,
    );

    let version = if opts.model_version.trim().is_empty() {
        "vlm"
    } else {
        opts.model_version.trim()
    };
    let mut payload = json!({
        "enable_formula": opts.enable_formula,
        "enable_table": opts.enable_table,
        "model_version": version,
        "files": [{ "name": filename, "is_ocr": opts.is_ocr, "data_id": "pm-paper" }]
    });
    if !opts.language.is_empty() && opts.language != "auto" {
        payload["language"] = json!(opts.language);
    }
    let body = client.request_upload(&payload).await?;
    let batch_id = body["data"]["batch_id"]
        .as_str()
        .filter(|s| valid_batch_id(s))
        .ok_or("MinerU 未返回有效的任务编号")?;
    let upload_raw = body["data"]["file_urls"][0]
        .as_str()
        .ok_or("MinerU 未返回上传链接")?;
    let upload_url = validate_external_https(upload_raw)?;

    emit_progress(channel, "uploading", "正在上传 PDF 到 MinerU…", None, None);
    let upload_client = build_client(&upload_url, Duration::from_secs(240))?;
    let upload_res = upload_client
        .put(upload_url)
        .body(pdf)
        .send()
        .await
        .map_err(|_| "上传 PDF 到 MinerU 失败，请检查网络")?;
    if !upload_res.status().is_success() {
        return Err(format!(
            "上传 PDF 失败（HTTP {}），请重试",
            upload_res.status().as_u16()
        ));
    }

    // Only the opaque task ID is resumable. Signed URLs and the Token must
    // never leave the transport layer or be copied into the queue journal.
    let _ = channel.send(MinerUProgress {
        stage: "submitted".into(),
        message: "已提交 MinerU，等待云端解析…".into(),
        extracted_pages: None,
        total_pages: None,
        batch_id: Some(batch_id.into()),
    });
    poll_cloud(&client, batch_id, channel).await
}

async fn poll_cloud(
    client: &cloud::Api<'_>,
    batch_id: &str,
    channel: &Channel<MinerUProgress>,
) -> Result<Vec<u8>> {
    if !valid_batch_id(batch_id) {
        return Err("无效的 MinerU 任务编号".into());
    }
    let started = Instant::now();
    loop {
        if started.elapsed() > POLL_TIMEOUT {
            return Err("MinerU 解析超时（超过 15 分钟），请稍后重试".into());
        }
        tokio::time::sleep(Duration::from_millis(2500)).await;
        let data = client.batch_status(batch_id).await?;
        let item = data["data"]["extract_result"]
            .as_array()
            .and_then(|arr| arr.first())
            .ok_or("MinerU 未返回任务详情")?;
        let state = item["state"].as_str().unwrap_or("pending");
        let extracted = item["extract_progress"]["extracted_pages"].as_u64();
        let total = item["extract_progress"]["total_pages"].as_u64();
        match state {
            "done" => {
                let zip_raw = item["full_zip_url"]
                    .as_str()
                    .ok_or("MinerU 未返回解析结果下载链接")?;
                let zip_url = validate_external_https(zip_raw)?;
                emit_progress(
                    channel,
                    "downloading",
                    "解析完成，正在下载结构化结果…",
                    total,
                    total,
                );
                let dl_client = build_client(&zip_url, Duration::from_secs(240))?;
                let dl_res = dl_client
                    .get(zip_url)
                    .send()
                    .await
                    .map_err(|_| "下载 MinerU 结果压缩包失败")?;
                if !dl_res.status().is_success() {
                    return Err(format!("下载结果失败（HTTP {}）", dl_res.status().as_u16()));
                }
                let bytes = read_limited(dl_res, MAX_RESULT).await?;
                if !bytes.starts_with(b"PK\x03\x04") {
                    return Err("下载的 MinerU 结果不是有效的 ZIP 压缩包".into());
                }
                emit_progress(channel, "done", "解析完成", total, total);
                return Ok(bytes);
            }
            "failed" => {
                return Err("MinerU 云端解析失败，请检查文件后重试。".into());
            }
            "running" | "converting" => {
                let msg = match (extracted, total) {
                    (Some(e), Some(t)) if t > 0 => format!("MinerU 正在解析（第 {e} / {t} 页）…"),
                    _ => "MinerU 正在解析版面、公式与表格…".into(),
                };
                emit_progress(channel, "parsing", msg, extracted, total);
            }
            _ => {
                emit_progress(
                    channel,
                    "queued",
                    "任务排队中，等待 MinerU 处理…",
                    extracted,
                    total,
                );
            }
        }
    }
}

async fn post_local(
    client: &Client,
    url: &Url,
    key: &str,
    field_name: &str,
    filename: &str,
    pdf: &[u8],
    opts: &ParseOptions,
) -> Result<reqwest::Response> {
    let formula = if opts.enable_formula { "true" } else { "false" };
    let table = if opts.enable_table { "true" } else { "false" };
    let parse_method = if opts.is_ocr { "ocr" } else { "auto" };
    let mut fields = vec![
        ("response_format_zip", "true"),
        ("return_md", "true"),
        ("return_content_list", "true"),
        ("return_images", "true"),
        ("formula_enable", formula),
        ("table_enable", table),
        ("parse_method", parse_method),
    ];
    let trimmed_model = opts.model_version.trim();
    if !trimmed_model.is_empty() && trimmed_model != "default" {
        fields.push(("backend", trimmed_model));
    }
    let trimmed_lang = opts.language.trim();
    if !trimmed_lang.is_empty() && trimmed_lang != "auto" {
        fields.push(("lang_list", trimmed_lang));
    }
    let (content_type, body) = build_multipart(field_name, filename, pdf, &fields);
    let mut req = client
        .post(url.clone())
        .header("Content-Type", content_type)
        .body(body);
    if !key.trim().is_empty() {
        req = req.bearer_auth(key.trim());
    }
    req.send()
        .await
        .map_err(|_| "无法连接本地 MinerU 服务，请确认服务已启动且地址正确".into())
}

async fn parse_local(
    url: &Url,
    key: &str,
    opts: &ParseOptions,
    filename: &str,
    pdf: Vec<u8>,
    channel: &Channel<MinerUProgress>,
) -> Result<Vec<u8>> {
    let client = build_client(url, Duration::from_secs(600))?;
    emit_progress(channel, "parsing", "正在通过本地 MinerU 服务解析 PDF…", None, None);
    let mut res = post_local(&client, url, key, "files", filename, &pdf, opts).await?;
    if res.status().as_u16() == 422 {
        // Fallback for standalone wrappers expecting singular `file`.
        res = post_local(&client, url, key, "file", filename, &pdf, opts).await?;
    }
    if !res.status().is_success() {
        return Err(format!(
            "本地 MinerU 服务返回 HTTP {}，请检查服务日志与参数配置",
            res.status().as_u16()
        ));
    }
    emit_progress(channel, "downloading", "正在接收本地解析结果…", None, None);
    let bytes = read_limited(res, MAX_RESULT).await?;
    if bytes.is_empty() {
        return Err("本地 MinerU 服务未返回解析内容".into());
    }
    emit_progress(channel, "done", "解析完成", None, None);
    Ok(bytes)
}

#[tauri::command]
pub async fn open_mineru_token_page() -> Result<()> {
    // Keep the destination fixed. The webview never supplies a URL or command.
    let page = include_str!("../../src/mineru-token-url.txt").trim();
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "macos")]
        let opener = "/usr/bin/open";
        #[cfg(target_os = "windows")]
        let opener = "explorer.exe";
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        let opener = "xdg-open";
        std::process::Command::new(opener).arg(page).status()
    })
    .await
    .ok()
    .and_then(|result| result.ok())
    .filter(|status| cfg!(target_os = "windows") || status.success())
    .map(|_| ())
    .ok_or_else(|| format!("请在浏览器打开 {page}"))
}

#[tauri::command]
pub fn cancel_mineru(task_id: String) {
    if let Ok(map) = ACTIVE_TASKS.lock()
        && let Some(task) = map.get(&task_id)
    {
        task.abort();
    }
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn mineru_parse(
    app: tauri::AppHandle,
    task_id: String,
    blob_id: String,
    filename: String,
    provider: String,
    base: String,
    key: String,
    use_stored_key: bool,
    model_version: String,
    language: Option<String>,
    enable_formula: Option<bool>,
    enable_table: Option<bool>,
    is_ocr: Option<bool>,
    resume_batch_id: Option<String>,
    on_progress: Channel<MinerUProgress>,
) -> Result<Response> {
    cancellable(task_id, async move {
        let url = mineru_endpoint(&base, &provider)?;
        let token = if use_stored_key {
            model_key::for_mineru(&url).await?
        } else {
            key
        };
        if let Some(batch) = resume_batch_id {
            if provider != "cloud" {
                return Err("本地解析不能接续云端任务".into());
            }
            let client = cloud::Api::new(&url, &token, Duration::from_secs(120))?;
            return poll_cloud(&client, &batch, &on_progress)
                .await
                .map(Response::new);
        }
        let pdf = tauri::async_runtime::spawn_blocking(move || read_pdf_blob(&app, &blob_id))
            .await
            .map_err(|_| "无法读取本地 PDF")??;
        let safe_name = sanitize_filename(&filename);
        let opts = ParseOptions {
            model_version,
            language: language.unwrap_or_else(|| "auto".into()),
            enable_formula: enable_formula.unwrap_or(true),
            enable_table: enable_table.unwrap_or(true),
            is_ocr: is_ocr.unwrap_or(false),
        };
        let bytes = match provider.as_str() {
            "cloud" => parse_cloud(&url, &token, &opts, &safe_name, pdf, &on_progress).await?,
            "local" => parse_local(&url, &token, &opts, &safe_name, pdf, &on_progress).await?,
            _ => return Err("不支持的 MinerU 服务类型".into()),
        };
        Ok(Response::new(bytes))
    })
    .await
}

#[tauri::command]
pub async fn test_mineru(
    provider: String,
    base: String,
    key: String,
    use_stored_key: bool,
) -> Result<String> {
    let url = mineru_endpoint(&base, &provider)?;
    let token = if use_stored_key {
        model_key::for_mineru(&url).await?
    } else {
        key
    };
    match provider.as_str() {
        "cloud" => cloud::Api::new(&url, &token, Duration::from_secs(15))?.probe().await,
        "local" => {
            let client = build_client(&url, Duration::from_secs(15))?;
            let mut probe = url.clone();
            let trimmed = probe
                .path()
                .trim_end_matches('/')
                .strip_suffix("/file_parse")
                .unwrap_or(probe.path().trim_end_matches('/'));
            probe.set_path(&format!("{trimmed}/openapi.json"));
            let mut req = client.get(probe);
            if !token.trim().is_empty() {
                req = req.bearer_auth(token.trim());
            }
            let res = req
                .send()
                .await
                .map_err(|_| "无法连接本地 MinerU 服务，请确认 mineru-api 已启动")?;
            let status = res.status().as_u16();
            if status == 401 || status == 403 {
                return Err(format!("本地服务拒绝访问（HTTP {status}），请检查密钥"));
            }
            if status < 500 {
                Ok("已连通本地 MinerU 服务".into())
            } else {
                Err(format!("本地 MinerU 服务异常（HTTP {status}）"))
            }
        }
        _ => Err("不支持的 MinerU 服务类型".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resumable_task_ids_cannot_change_the_query_url() {
        assert!(valid_batch_id("valid-12_id"));
        for invalid in ["", "../other", "task?key=value", "/path", &"a".repeat(161)] {
            assert!(!valid_batch_id(invalid));
        }
    }

    #[test]
    #[ignore = "requires temporary loopback permission"]
    fn resume_after_throttling_polls_only_the_existing_batch() {
        use std::io::{BufRead, BufReader, Read, Write};
        use std::net::TcpListener;
        use tauri::ipc::InvokeResponseBody;
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let endpoint = mineru_endpoint(&origin, "cloud").unwrap();
        let server = std::thread::spawn(move || {
            for (i, path) in [
                "POST /api/v4/file-urls/batch",
                "PUT /upload",
                "GET /api/v4/extract-results/batch/batch-1",
                "GET /api/v4/extract-results/batch/batch-1",
                "GET /result",
            ]
            .into_iter()
            .enumerate()
            {
                let (mut stream, _) = listener.accept().unwrap();
                let mut reader = BufReader::new(&stream);
                let mut lines = reader.by_ref().lines().map(|s| s.unwrap());
                assert_eq!(lines.next().unwrap(), format!("{path} HTTP/1.1"));
                let headers: Vec<_> = lines
                    .take_while(|s| !s.is_empty())
                    .map(|l| l.to_ascii_lowercase())
                    .collect();
                let credential = headers
                    .iter()
                    .find_map(|h| h.strip_prefix("authorization: "));
                assert_eq!(
                    credential,
                    (i != 1 && i != 4).then_some("bearer fixture-only")
                );
                let len = headers
                    .iter()
                    .find_map(|h| h.strip_prefix("content-length: "))
                    .unwrap_or("0")
                    .parse::<usize>()
                    .unwrap();
                let mut request = vec![0; len];
                reader.read_exact(&mut request).unwrap();
                if i == 1 {
                    assert_eq!(request, b"%PDF-fixture");
                }
                let status = if i == 2 {
                    "429 Too Many Requests"
                } else {
                    "200 OK"
                };
                let body = match i {
                    0 => json!({"code":0,"data":{"batch_id":"batch-1","file_urls":[format!("{origin}/upload")]}}).to_string(),
                    3 => json!({"code":0,"data":{"extract_result":[{"state":"done","full_zip_url":format!("{origin}/result")}]}}).to_string(),
                    4 => "PK\u{3}\u{4}fixture".to_string(),
                    _ => String::new(),
                };
                write!(
                    stream,
                    "HTTP/1.1 {status}\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
            }
        });
        let (tx, rx) = std::sync::mpsc::channel();
        let channel = Channel::new(move |event| {
            let InvokeResponseBody::Json(text) = event else {
                panic!("expected progress")
            };
            assert!(!text.contains("http") && !text.contains("fixture-only"));
            let message: serde_json::Value = serde_json::from_str(&text).unwrap();
            if message["stage"] == "submitted" {
                tx.send(message["batchId"].as_str().unwrap().to_string())
                    .unwrap();
            }
            Ok(())
        });
        tauri::async_runtime::block_on(async {
            let opts = ParseOptions {
                model_version: "vlm".into(),
                language: "auto".into(),
                enable_formula: true,
                enable_table: true,
                is_ocr: false,
            };
            let err = parse_cloud(
                &endpoint,
                "fixture-only",
                &opts,
                "paper.pdf",
                b"%PDF-fixture".to_vec(),
                &channel,
            )
            .await
            .unwrap_err();
            assert!(err.contains("429"));
            let batch = rx.try_recv().unwrap();
            assert_eq!(batch, "batch-1");
            let api = cloud::Api::new(&endpoint, "fixture-only", Duration::from_secs(5)).unwrap();
            let bytes = poll_cloud(&api, &batch, &channel).await.unwrap();
            assert_eq!(bytes, b"PK\x03\x04fixture");
        });
        server.join().unwrap();
    }

    #[test]
    fn cancellation_drops_in_flight_work_and_releases_the_slot() {
        tauri::async_runtime::block_on(async {
            let id = "test-cancel-stalled".to_string();
            let cancel_id = id.clone();
            let result = cancellable(id.clone(), async move {
                cancel_mineru(cancel_id);
                std::future::pending::<Result<()>>().await
            });
            let outcome = tokio::time::timeout(Duration::from_secs(2), result)
                .await
                .unwrap();
            assert_eq!(outcome.unwrap_err(), "已取消 MinerU 解析");
            assert!(!ACTIVE_TASKS.lock().unwrap().contains_key(&id));
        });
    }

    #[test]
    fn validate_mineru_endpoints() {
        for base in [
            "https://mineru.net/apiManage/docs",
            "https://mineru.net/apiManage/token/",
            "https://mineru.net/api/v4/",
            "https://mineru.net/api/v4/extract/task",
        ] {
            assert_eq!(mineru_endpoint(base, "cloud").unwrap().as_str(), "https://mineru.net/api/v4");
        }
        assert_eq!(
            mineru_endpoint("https://proxy.example/tenant/api/v4/", "cloud").unwrap().as_str(),
            "https://proxy.example/tenant/api/v4"
        );
        assert_eq!(
            mineru_endpoint("https://mineru.net", "cloud").unwrap().as_str(),
            "https://mineru.net/api/v4"
        );
        assert_eq!(
            mineru_endpoint("https://mineru.net/api/v4/file-urls/batch", "cloud")
                .unwrap()
                .as_str(),
            "https://mineru.net/api/v4"
        );
        assert_eq!(
            mineru_endpoint("http://127.0.0.1:8000/", "local").unwrap().as_str(),
            "http://127.0.0.1:8000/file_parse"
        );
        assert_eq!(
            mineru_endpoint("http://localhost:8000/v1/file_parse", "local")
                .unwrap()
                .as_str(),
            "http://localhost:8000/v1/file_parse"
        );
        for bad in [
            "http://remote.example",
            "file:///tmp",
            "https://user@mineru.net",
            "https://mineru.net?token=abc",
        ] {
            assert!(mineru_endpoint(bad, "cloud").is_err());
            assert!(mineru_endpoint(bad, "local").is_err());
        }
    }

    #[test]
    fn multipart_payload_contains_fields_and_pdf() {
        let (ct, body) = build_multipart(
            "files",
            "attention.pdf",
            b"%PDF-1.7\n%%EOF",
            &[("response_format_zip", "true"), ("return_content_list", "true")],
        );
        assert!(ct.starts_with("multipart/form-data; boundary="));
        let text = String::from_utf8_lossy(&body);
        assert!(text.contains("name=\"response_format_zip\"\r\n\r\ntrue"));
        assert!(text.contains("name=\"files\"; filename=\"attention.pdf\""));
        assert!(text.contains("%PDF-1.7\n%%EOF"));
    }

    #[test]
    fn filename_sanitization_blocks_path_and_quotes() {
        assert_eq!(sanitize_filename("../bad\"name\n"), "..badname.pdf");
        assert_eq!(sanitize_filename("Attention.PDF"), "Attention.PDF");
        assert_eq!(sanitize_filename("   "), "paper.pdf");
    }
}
