//! The v4 control API is the only destination for the MinerU credential.
//! Signed upload and download URLs use separate, unauthenticated clients.
use super::{build_client, read_limited};
use crate::Result;
use reqwest::{Client, RequestBuilder, Url};
use serde_json::Value;
use std::time::Duration;

const EMPTY_BATCH: &str = "00000000-0000-0000-0000-000000000000";

fn trim_copy(value: &str) -> &str {
    value.trim_matches(|c: char| {
        c.is_whitespace() || matches!(c, '\u{feff}' | '\u{200b}' | '"' | '\'' | '“' | '”')
    })
}

// Covers new input and tokens saved by an older desktop build. A proxy may use
// opaque tokens, so never require a specific JWT layout or decode its contents.
pub(crate) fn cloud_token(raw: &str) -> Result<&str> {
    let mut token = trim_copy(raw);
    if let Some((header, value)) = token.split_once([':', '：'])
        && header.trim().eq_ignore_ascii_case("authorization")
    {
        token = trim_copy(value);
    }
    while let Some((prefix, value)) = token.split_once(char::is_whitespace)
        && prefix.eq_ignore_ascii_case("bearer")
    {
        token = trim_copy(value);
    }
    if token.is_empty() || token.eq_ignore_ascii_case("bearer") {
        return Err("请填写 MinerU API Token。".into());
    }
    // Also intercept labelled key pairs pasted into an older build and saved.
    // Do not guess the type of an opaque proxy token from its length.
    if let Some((label, _)) = token.split_once([':', '：', '='])
        && matches!(
            label
                .trim()
                .replace([' ', '_', '-'], "")
                .to_ascii_lowercase()
                .as_str(),
            "accesskey" | "accesskeyid" | "secretkey" | "secretaccesskey" | "ak" | "sk"
        )
    {
        return Err("这是 AK/SK 凭据。请在 MinerU 的「Token 管理」创建单个 API Token。".into());
    }
    if token.contains("...") || token.contains(['*', '…', '•', '●']) {
        return Err(
            "Token 可能已隐藏或截断，请在 MinerU 的 Token 管理页点复制，粘贴完整值。".into(),
        );
    }
    if !token.bytes().all(|b| b.is_ascii_graphic())
        || token.contains(['"', '\'', '<', '>'])
        || token.starts_with("https://")
        || token.starts_with("http://")
    {
        return Err("Token 格式不正确，请从 MinerU 的 Token 管理页重新复制完整值。".into());
    }
    Ok(token)
}

pub(super) struct Api<'a> {
    client: Client,
    base: &'a str,
    token: &'a str,
}

impl<'a> Api<'a> {
    pub(super) fn new(base: &'a Url, token: &'a str, timeout: Duration) -> Result<Self> {
        Ok(Self {
            token: cloud_token(token)?,
            base: base.as_str().trim_end_matches('/'),
            client: build_client(base, timeout)?,
        })
    }

    async fn send(&self, request: RequestBuilder, probe: bool) -> Result<Value> {
        let response = request
            .bearer_auth(self.token)
            .header("Accept", "application/json")
            .send()
            .await
            .map_err(|_| "无法连接 MinerU 云端服务，请检查网络和服务地址。")?;
        let status = response.status().as_u16();
        let bytes = read_limited(response, 1024 * 1024).await?;
        let body = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        validate(status, &body, probe)?;
        Ok(body)
    }

    pub(super) async fn request_upload(&self, payload: &Value) -> Result<Value> {
        let url = format!("{}/file-urls/batch", self.base);
        self.send(self.client.post(url).json(payload), false).await
    }

    fn query(&self, id: &str) -> RequestBuilder {
        self.client
            .get(format!("{}/extract-results/batch/{id}", self.base))
            .header("Content-Type", "application/json")
    }

    pub(super) async fn batch_status(&self, id: &str) -> Result<Value> {
        self.send(self.query(id), false).await
    }

    pub(super) async fn probe(&self) -> Result<String> {
        // A nil UUID cannot identify a user's real document. Never create a
        // task, send a filename or spend any parsing quota during a check.
        self.send(self.query(EMPTY_BATCH), true).await?;
        Ok("查询接口已连通。未上传文献，解析权限以实际提交结果为准。".into())
    }
}

fn validate(status: u16, body: &Value, probe: bool) -> Result<()> {
    // Some gateways report authentication failures in JSON even with HTTP 200.
    // Never echo server messages, which may include the supplied credential.
    let codes = [
        body["msgCode"].as_str(),
        body["code"].as_str(),
        body["msg_code"].as_str(),
    ];
    if codes.contains(&Some("A0211")) {
        return Err(format!(
            "MinerU Token 已过期（A0211，HTTP {status}）。请在 Token 管理页创建新 Token 并重新粘贴。"
        ));
    }
    if codes.contains(&Some("A0202")) {
        return Err(format!(
            "MinerU 拒绝了 Token（A0202，HTTP {status}）。请检查 Token 是否完整、有效。若新 Token 仍失败，请联系 MinerU 核查账号。"
        ));
    }
    let code = body["code"]
        .as_i64()
        .or_else(|| body["code"].as_str()?.parse().ok());
    match status {
        401 => return Err("MinerU 拒绝了认证（HTTP 401）。请点击「获取 API Token」复制单个有效 Token，不能直接使用 Access Key 或 Secret Key。".into()),
        403 => return Err("MinerU 拒绝访问（HTTP 403），请检查账号或代理的接口权限。".into()),
        429 if code != Some(-60018) => return Err("MinerU 请求过于频繁（HTTP 429），请稍后重试。".into()),
        300..=399 => return Err(format!("服务地址发生重定向（HTTP {status}），为保护 Token 已停止请求。请填写最终 API 地址。")),
        500..=599 => return Err(format!("MinerU 服务暂时不可用（HTTP {status}），请稍后重试。")),
        _ => {}
    }
    // Only the documented task-not-found response is expected for the probe.
    // A generic 404, login page or arbitrary JSON does not establish connectivity.
    if probe && matches!(status, 200 | 404) && code == Some(-60012) {
        return Ok(());
    }
    if let Some(n) = code.filter(|n| *n != 0) {
        let hint = match n {
            -60012 => "找不到解析任务，请重新提交。",
            -60013 => "当前账号没有权限查询该任务。",
            -60018 => "今日解析任务已达上限，请明天重试。",
            -60005 => "文档过大，请拆分后重试。",
            -60006 => "文档页数超过上限，请拆分后重试。",
            -500 | -10002 => "请求参数有误，请核对接口版本和解析选项。",
            _ => "请核对服务地址、解析选项或稍后重试。",
        };
        return Err(format!("MinerU 返回错误 {n}（HTTP {status}）。{hint}"));
    }
    if !(200..300).contains(&status)
        || code != Some(0)
        || (probe && !body["data"]["extract_result"].is_array())
    {
        return Err(format!(
            "未收到 MinerU v4 的有效响应（HTTP {status}）。请检查服务地址，官方地址为 https://mineru.net。"
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn accepts_pasted_headers_and_preserves_plain_tokens() {
        for input in [
            "example.token.value",
            "  example.token.value\u{200b}",
            "\u{feff}Bearer example.token.value",
            "authorization: bEaReR  example.token.value",
            "'Authorization: Bearer example.token.value'",
            "Bearer Bearer example.token.value",
        ] {
            assert_eq!(cloud_token(input).unwrap(), "example.token.value");
        }
        assert_eq!(cloud_token("opaque-token_1=").unwrap(), "opaque-token_1=");
        for input in [
            "",
            "Bearer ",
            "Authorization: Bearer",
            "sample...masked",
            "sample****",
            "sample…",
            "sample\nsecond",
            "sample with spaces",
            "https://mineru.net/apiManage/token",
        ] {
            assert!(!cloud_token(input).unwrap_err().contains("sample"));
        }
    }

    #[test]
    fn labelled_key_pairs_never_become_bearer_tokens() {
        for input in [
            "Access Key: sample",
            "Secret Key: sample",
            "Secret Access Key：sample",
            "AccessKeyID=sample",
            "access_key: sample\nsecret_key: other",
            "Bearer AK:sample",
        ] {
            let error = cloud_token(input).unwrap_err();
            assert!(error.contains("AK/SK") && !error.contains("sample"));
        }
    }

    #[test]
    fn auth_errors_survive_http_and_json_variations_without_echoing_secrets() {
        for (http, body, expected) in [
            (
                401,
                json!({"msgCode":"A0202","msg":"secret-fixture"}),
                "A0202",
            ),
            (200, json!({"code":"A0211"}), "已过期"),
            (401, json!({"code":401,"msg_code":"A0211"}), "A0211"),
            (200, json!({"code":0,"msgCode":"A0202"}), "A0202"),
            (401, Value::Null, "HTTP 401"),
            (403, json!({"code":-60012}), "HTTP 403"),
            (401, json!({"code":-60012}), "HTTP 401"),
            (200, json!({"code":-60013}), "没有权限"),
            (200, json!({"code":-60018}), "今日"),
            (302, Value::Null, "重定向"),
            (429, Value::Null, "HTTP 429"),
            (429, json!({"code":-60018}), "今日"),
            (503, Value::Null, "HTTP 503"),
        ] {
            for probe in [true, false] {
                let error = validate(http, &body, probe).unwrap_err();
                assert!(error.contains(expected), "{error}");
                assert!(!error.contains("secret-fixture"));
            }
        }
    }

    #[test]
    fn only_a_v4_query_result_or_expected_missing_probe_counts_as_reachable() {
        for status in [200, 404] {
            for code in [json!(-60012), json!("-60012")] {
                let missing = json!({"code":code});
                assert!(validate(status, &missing, true).is_ok());
                assert!(validate(status, &missing, false).is_err());
            }
            for other in [
                Value::Null,
                json!({}),
                json!({"code":0}),
                json!({"code":-10002}),
            ] {
                assert!(validate(status, &other, true).is_err());
            }
        }
        assert!(validate(200, &json!({"code":0,"data":{"extract_result":[]}}), true).is_ok());
    }

    #[test]
    #[ignore = "requires temporary loopback permission"]
    fn v4_probe_and_submission_send_one_bearer_header_and_handle_real_http() {
        use std::io::{BufRead, BufReader, Read, Write};
        use std::net::TcpListener;
        use std::thread;

        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = thread::spawn(move || {
            for (i, (status, body)) in [
                (
                    "401 Unauthorized",
                    r#"{"msgCode":"A0202","msg":"user authenticate failed"}"#,
                ),
                ("401 Unauthorized", "login required"),
                ("200 OK", r#"{"code":"A0211"}"#),
                ("200 OK", "<html>login</html>"),
                ("404 Not Found", r#"{"code":-60012}"#),
                ("200 OK", r#"{"code":0,"data":{"batch_id":"fixture"}}"#),
                (
                    "200 OK",
                    r#"{"code":0,"data":{"extract_result":[{"state":"pending"}]}}"#,
                ),
                ("307 Temporary Redirect", ""),
            ]
            .into_iter()
            .enumerate()
            {
                let (mut stream, _) = listener.accept().unwrap();
                let mut input = BufReader::new(&stream);
                let mut lines = input.by_ref().lines().map(|l| l.unwrap());
                let path = match i {
                    5 => "POST /api/v4/file-urls/batch HTTP/1.1".to_string(),
                    6 => "GET /api/v4/extract-results/batch/fixture HTTP/1.1".to_string(),
                    _ => format!("GET /api/v4/extract-results/batch/{EMPTY_BATCH} HTTP/1.1"),
                };
                assert_eq!(lines.next().unwrap(), path);
                let headers: Vec<_> = lines
                    .take_while(|s| !s.is_empty())
                    .map(|s| s.to_ascii_lowercase())
                    .collect();
                let auth: Vec<_> = headers
                    .iter()
                    .filter_map(|s| s.strip_prefix("authorization: "))
                    .collect();
                assert_eq!(auth, ["bearer fixture-only"]);
                assert_eq!(
                    headers
                        .iter()
                        .filter(|s| *s == "content-type: application/json")
                        .count(),
                    1
                );
                let len: usize = headers
                    .iter()
                    .find_map(|s| s.strip_prefix("content-length: "))
                    .unwrap_or("0")
                    .parse()
                    .unwrap();
                if i == 5 {
                    let mut buf = vec![0; len];
                    input.read_exact(&mut buf).unwrap();
                    assert_eq!(
                        serde_json::from_slice::<Value>(&buf).unwrap(),
                        json!({"files":[]})
                    );
                } else {
                    assert_eq!(len, 0);
                }
                write!(stream, "HTTP/1.1 {status}\r\nLocation: /other\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
            }
        });
        tauri::async_runtime::block_on(async {
            for expected in ["A0202", "HTTP 401", "A0211", "有效响应", ""] {
                let result = crate::mineru::test_mineru(
                    "cloud".into(),
                    base.clone(),
                    "Bearer fixture-only".into(),
                    false,
                )
                .await;
                if expected.is_empty() {
                    assert!(result.unwrap().contains("未上传"));
                } else {
                    assert!(result.unwrap_err().contains(expected));
                }
            }
            let url = crate::mineru::mineru_endpoint(&base, "cloud").unwrap();
            let api = Api::new(&url, "fixture-only", Duration::from_secs(4)).unwrap();
            let batch = api.request_upload(&json!({"files":[]})).await.unwrap();
            assert_eq!(batch["data"]["batch_id"], "fixture");
            let state = api.batch_status("fixture").await.unwrap();
            assert_eq!(state["data"]["extract_result"][0]["state"], "pending");
            assert!(api.probe().await.unwrap_err().contains("307"));
        });
        server.join().unwrap();
    }
}
