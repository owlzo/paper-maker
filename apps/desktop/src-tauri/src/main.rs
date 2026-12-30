#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod model_key;
mod samples;
mod typeset;
mod zotero;

use rusqlite::{Connection, params};
use serde_json::{Value, json};
use std::{fs, path::PathBuf, time::Duration};
use tauri::{
    Manager,
    ipc::{InvokeBody, Request, Response},
};

type Result<T> = std::result::Result<T, String>;

fn root(app: &tauri::AppHandle) -> Result<PathBuf> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

fn database(app: &tauri::AppHandle) -> Result<Connection> {
    let dir = root(app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let db = Connection::open(dir.join("library.sqlite3")).map_err(|e| e.to_string())?;
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS items(id TEXT PRIMARY KEY, info TEXT, content BLOB);
         CREATE TABLE IF NOT EXISTS library_files(id TEXT PRIMARY KEY, content BLOB NOT NULL);",
    )
    .map_err(|e| e.to_string())?;
    Ok(db)
}

#[tauri::command]
fn storage_path(app: tauri::AppHandle) -> Result<String> {
    Ok(root(&app)?.to_string_lossy().into_owned())
}

// The old bundle persisted read/star changes as metadata-only rows.
// Never discard an imported file, even if its ID collides with a retired one.
fn retire_demo_records(db: &Connection) -> rusqlite::Result<usize> {
    db.execute(
        "DELETE FROM items WHERE content IS NULL AND id IN (SELECT value FROM json_each(?1))",
        [include_str!("../../src/retired-ids.json")],
    )
}

#[tauri::command]
fn entries(app: tauri::AppHandle) -> Result<Vec<Value>> {
    let db = database(&app)?;
    retire_demo_records(&db).map_err(|e| e.to_string())?;
    load_entries(&db)
}

// A legacy import could stop after writing the blob and before saving info.
// Return lightweight descriptors for those rows. Merely opening the library
// must not change a recovered attachment or invent bibliographic metadata.
fn load_entries(db: &Connection) -> Result<Vec<Value>> {
    let mut stmt = db
        .prepare("SELECT info FROM items WHERE info IS NOT NULL ORDER BY rowid")
        .map_err(|e| e.to_string())?;
    let records = stmt
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|e| e.to_string())?;
    let mut items = records
        .map(|row| {
            serde_json::from_str(&row.map_err(|e| e.to_string())?).map_err(|e| e.to_string())
        })
        .collect::<Result<Vec<Value>>>()?;
    let mut pending = db
        .prepare(
            "SELECT id, length(content), instr(substr(content, 1, 1024), X'255044462D')
         FROM items WHERE info IS NULL AND length(content) > 0 ORDER BY rowid",
        )
        .map_err(|e| e.to_string())?;
    let files = pending
        .query_map([], |row| {
            let id: String = row.get(0)?;
            let size: i64 = row.get(1)?;
            let pdf: i64 = row.get(2)?;
            Ok(json!({"id":id, "size":size, "pendingFile": if pdf > 0 {"pdf"} else {"csv"}}))
        })
        .map_err(|e| e.to_string())?;
    for file in files {
        items.push(file.map_err(|e| e.to_string())?);
    }
    Ok(items)
}

// One frame contains a little-endian JSON size, metadata, then raw file bytes.
// Commit the attachment and its parent in the same SQLite transaction.
fn store_file(db: &mut Connection, frame: &[u8]) -> Result<()> {
    let header = frame.get(..4).ok_or("文件头不完整")?;
    let length = u32::from_le_bytes(header.try_into().unwrap()) as usize;
    if length > 16 * 1024 * 1024 || 4 + length >= frame.len() {
        return Err("文件头无效或附件为空".into());
    }
    let (json, bytes) = frame[4..].split_at(length);
    if bytes.len() > 100 * 1024 * 1024 {
        return Err("文件超过 100 MB".into());
    }
    let data: Value = serde_json::from_slice(json).map_err(|_| "题录格式不正确")?;
    let blob_id = data["blobId"].as_str().ok_or("缺少文件编号")?;
    let work = &data["work"];
    let id = work["id"].as_str().ok_or("缺少文献编号")?;
    let file = std::iter::once(work)
        .chain(work["attachments"].as_array().into_iter().flatten())
        .find(|f| f["blobId"].as_str() == Some(blob_id))
        .ok_or("文件未关联到文献")?;
    if file["size"].as_u64() != Some(bytes.len() as u64)
        || !matches!(file["kind"].as_str(), Some("pdf" | "csv"))
    {
        return Err("附件信息不匹配".into());
    }
    let tx = db.transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO library_files(id,content) VALUES (?1,?2)",
        params![blob_id, bytes],
    )
    .map_err(|e| e.to_string())?;
    tx.execute("INSERT INTO items(id,info) VALUES (?1,?2) ON CONFLICT(id) DO UPDATE SET info=excluded.info",params![id,work.to_string()]).map_err(|e|e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

#[tauri::command]
fn save_file(app: tauri::AppHandle, request: Request<'_>) -> Result<()> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("无效的文件内容".into());
    };
    store_file(&mut database(&app)?, bytes)
}

#[tauri::command]
fn save_entries(app: tauri::AppHandle, items: Vec<Value>) -> Result<()> {
    let mut db = database(&app)?;
    let tx = db.transaction().map_err(|e| e.to_string())?;
    for item in items {
        let id = item["id"].as_str().ok_or("缺少文献编号")?;
        tx.execute("INSERT INTO items (id,info) VALUES (?1,?2) ON CONFLICT(id) DO UPDATE SET info=excluded.info",params![id,item.to_string()]).map_err(|e|e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())
}

#[tauri::command]
fn read_blob(app: tauri::AppHandle, id: String) -> Result<Response> {
    let bytes: Vec<u8> = database(&app)?
        .query_row("SELECT content FROM library_files WHERE id=?1 UNION ALL SELECT content FROM items WHERE id=?1 LIMIT 1", [id], |row| {
            row.get(0)
        })
        .map_err(|e| e.to_string())?;
    Ok(Response::new(bytes))
}

#[tauri::command]
async fn export_text(name: String, text: String) -> Result<bool> {
    let ext = match name.rsplit_once('.') {
        Some((_, "ris")) => "ris",
        Some((_, "json")) => "json",
        Some((_, "bib")) => "bib",
        Some((_, "tex")) => "tex",
        _ => "md",
    };
    save_as(name, ext, text.into_bytes()).await
}

#[tauri::command]
async fn save_archive(request: Request<'_>) -> Result<bool> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    let name = request
        .headers()
        .get("x-paper-name")
        .and_then(|v| STANDARD.decode(v.as_bytes()).ok())
        .and_then(|v| String::from_utf8(v).ok())
        .unwrap_or_else(|| "paper.zip".into());
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("无法读取导出文件".into());
    };
    let library = request
        .headers()
        .get("x-archive-kind")
        .is_some_and(|h| h == "library");
    let limit = if library { 128 } else { 40 };
    if !bytes.starts_with(b"PK\x03\x04") || bytes.len() > limit * 1024 * 1024 {
        return Err("压缩包无效或过大".into());
    }
    save_as(name, "zip", bytes.to_vec()).await
}

#[tauri::command]
async fn save_pdf(name: String, bytes: Vec<u8>) -> Result<bool> {
    typeset::check_pdf(&bytes)?;
    save_as(name, "pdf", bytes).await
}

async fn save_as(name: String, ext: &'static str, bytes: Vec<u8>) -> Result<bool> {
    let safe = name.replace(['/', '\\', ':'], "_");
    let safe = if safe.ends_with(&format!(".{ext}")) {
        safe
    } else {
        format!("{safe}.{ext}")
    };
    let Some(file) = rfd::AsyncFileDialog::new()
        .set_file_name(safe)
        .add_filter(ext, [ext].as_slice())
        .save_file()
        .await
    else {
        return Ok(false);
    };
    fs::write(file.path(), bytes).map_err(|_| "保存失败，请检查文件权限和可用空间".to_string())?;
    Ok(true)
}

fn local_model(url: &reqwest::Url) -> bool {
    matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
}

fn chat_endpoint(base: &str) -> Result<reqwest::Url> {
    let mut url = reqwest::Url::parse(base.trim()).map_err(|_| "请填写完整的接口地址")?;
    if !(url.scheme() == "https" || (local_model(&url) && url.scheme() == "http"))
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("请使用 HTTPS 接口或 localhost 本地接口，不要在地址中包含密钥或参数".into());
    }
    let path = url.path().trim_end_matches('/');
    let path = path.strip_suffix("/chat/completions").unwrap_or(path);
    url.set_path(&format!("{path}/chat/completions"));
    Ok(url)
}

#[tauri::command]
async fn chat(
    base: String,
    key: String,
    use_stored_key: bool,
    model: String,
    messages: Vec<Value>,
) -> Result<String> {
    let url = chat_endpoint(&base)?;
    let key = if use_stored_key {
        model_key::for_chat(&url).await?
    } else {
        key
    };
    let mut builder = reqwest::Client::builder();
    if local_model(&url) {
        builder = builder.no_proxy();
    }
    let client = builder
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(90))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "无法初始化网络")?;
    let mut request = client
        .post(url)
        .json(&json!({"model":model,"messages":messages,"stream":false}));
    if !key.trim().is_empty() {
        request = request.bearer_auth(key.trim());
    }
    let response = request
        .send()
        .await
        .map_err(|_| "连接失败，请检查地址、服务和网络")?;
    if !response.status().is_success() {
        return Err(format!(
            "服务返回 HTTP {}，请检查接口、密钥和模型名称",
            response.status().as_u16()
        ));
    }
    let data: Value = response
        .json()
        .await
        .map_err(|_| "接口返回的内容无法解析")?;
    data["choices"][0]["message"]["content"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .map(str::to_owned)
        .ok_or("未返回文本，请检查接口是否兼容 Chat Completions".into())
}

fn main() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder
        .menu(|app| {
            use tauri::menu::{Menu, MenuItem, MenuItemKind, PredefinedMenuItem};
            let menu = Menu::default(app)?;
            if let Some(MenuItemKind::Submenu(application)) = menu.items()?.first() {
                let settings =
                    MenuItem::with_id(app, "settings", "设置…", true, Some("Cmd+Comma"))?;
                application.insert_items(&[&settings, &PredefinedMenuItem::separator(app)?], 2)?;
            }
            Ok(menu)
        })
        .on_menu_event(|app, event| {
            use tauri::Emitter;
            if event.id().as_ref() == "settings" {
                let _ = app.emit_to("main", "open-settings", ());
            }
        });
    builder
        .invoke_handler(tauri::generate_handler![
            entries,
            save_entries,
            save_file,
            zotero::zotero_page,
            zotero::zotero_pdf,
            samples::sample_pdf,
            read_blob,
            export_text,
            typeset::compile_paper,
            save_pdf,
            save_archive,
            storage_path,
            model_key::save_model_key,
            chat
        ])
        .run(tauri::generate_context!())
        .expect("无法启动 Paper Maker");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn retire_only_bundled_records() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE items(id TEXT PRIMARY KEY, info TEXT, content BLOB);
            INSERT INTO items VALUES ('adaptation','{}',NULL), ('canopy','{}',NULL),
            ('remote','{}',X'01'), ('my-record','{}',NULL), ('arxiv-1706.03762','{}',X'02');",
        )
        .unwrap();
        assert_eq!(retire_demo_records(&db).unwrap(), 2);
        assert_eq!(retire_demo_records(&db).unwrap(), 0);
        let remaining: i32 = db
            .query_row("SELECT count(*) FROM items", [], |r| r.get(0))
            .unwrap();
        assert_eq!(remaining, 3);
    }

    #[test]
    fn interrupted_legacy_files_are_visible_without_rewriting() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            r#"CREATE TABLE items(id TEXT PRIMARY KEY,info TEXT,content BLOB);
            INSERT INTO items VALUES('active','{"id":"active"}',NULL);
            INSERT INTO items VALUES('pdf-only',NULL, X'00255044462D31');
            INSERT INTO items VALUES('csv-only',NULL, X'412C42');
            INSERT INTO items VALUES('empty',NULL,NULL);"#,
        )
        .unwrap();
        let data = load_entries(&db).unwrap();
        assert_eq!(data.len(), 3);
        assert_eq!(data[0], json!({"id":"active"}));
        assert_eq!(
            data[1],
            json!({"id":"pdf-only","size":7,"pendingFile":"pdf"})
        );
        assert_eq!(
            data[2],
            json!({"id":"csv-only","size":3,"pendingFile":"csv"})
        );
        let count: i32 = db
            .query_row("SELECT COUNT(*) FROM items WHERE info IS NULL", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(count, 3);
        db.execute(
            r#"UPDATE items SET info='{"id":"pdf-only"}' WHERE id='pdf-only'"#,
            [],
        )
        .unwrap();
        let restored = load_entries(&db).unwrap();
        assert_eq!(restored.len(), 3);
        assert_eq!(restored[1], json!({"id":"pdf-only"}));
    }

    #[test]
    fn attachment_and_metadata_are_atomic() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE items(id TEXT PRIMARY KEY,info TEXT,content BLOB);
            CREATE TABLE library_files(id TEXT PRIMARY KEY, content BLOB NOT NULL);
            INSERT INTO items VALUES('old','{}',X'AA');
            CREATE TRIGGER fail BEFORE UPDATE ON items BEGIN SELECT RAISE(ABORT,'stop'); END;",
        )
        .unwrap();
        let meta = json!({"blobId":"f","work":{"id":"old","attachments":[{"blobId":"f","kind":"pdf","size":7}]}}).to_string();
        let frame = [
            (meta.len() as u32).to_le_bytes().as_slice(),
            meta.as_bytes(),
            b"%PDF-17",
        ]
        .concat();
        assert!(store_file(&mut db, &frame).is_err());
        assert_eq!(
            db.query_row("SELECT COUNT(*) FROM library_files", [], |r| r
                .get::<_, i32>(0))
                .unwrap(),
            0
        );
        db.execute_batch("DROP TRIGGER fail;").unwrap();
        assert!(store_file(&mut db, &frame[..frame.len() - 1]).is_err());
        store_file(&mut db, &frame).unwrap();
        assert!(store_file(&mut db, &frame).is_err());
        let old: Vec<u8> = db
            .query_row("SELECT content FROM items WHERE id='old'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(old, [170]);
        let metadata: String = db
            .query_row("SELECT info FROM items WHERE id='old'", [], |r| r.get(0))
            .unwrap();
        assert!(metadata.contains("attachments"));
    }

    #[test]
    #[ignore = "requires temporary loopback permission"]
    fn chat_sends_only_expected_content_and_does_not_follow_redirects() {
        use std::io::{BufRead, BufReader, Read, Write};
        use std::net::TcpListener;
        use std::thread;

        for (key, status) in [
            ("", "200 OK"),
            ("fixture", "200 OK"),
            ("fixture", "307 Temporary Redirect"),
        ] {
            let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
            let base = format!(
                "http://{}/v1/chat/completions/",
                listener.local_addr().unwrap()
            );
            let server = thread::spawn(move || {
                let (mut conn, _) = listener.accept().unwrap();
                let mut reader = BufReader::new(&conn);
                let mut lines = reader.by_ref().lines().map(|line| line.unwrap());
                assert_eq!(lines.next().unwrap(), "POST /v1/chat/completions HTTP/1.1");
                let headers = lines
                    .take_while(|line| !line.is_empty())
                    .map(|line| line.to_lowercase())
                    .collect::<Vec<_>>();
                let auth = headers
                    .iter()
                    .find_map(|line| line.strip_prefix("authorization: "));
                assert_eq!(
                    auth,
                    if key.is_empty() {
                        None
                    } else {
                        Some("bearer fixture")
                    }
                );
                let len = headers
                    .iter()
                    .find_map(|line| line.strip_prefix("content-length: "))
                    .unwrap()
                    .parse()
                    .unwrap();
                let mut data = vec![0; len];
                reader.read_exact(&mut data).unwrap();
                assert_eq!(
                    serde_json::from_slice::<Value>(&data).unwrap(),
                    json!({
                        "model":"demo-model","stream":false,
                        "messages":[{"role":"user","content":"Reply only with OK."}]
                    })
                );
                let body = r#"{"choices":[{"message":{"content":"OK"}}]}"#;
                write!(&mut conn, "HTTP/1.1 {status}\r\nLocation: /other\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
            });
            let result = tauri::async_runtime::block_on(chat(
                base,
                key.into(),
                false,
                "demo-model".into(),
                vec![json!({"role":"user","content":"Reply only with OK."})],
            ));
            server.join().unwrap();
            if status.starts_with("200") {
                assert_eq!(result.unwrap(), "OK")
            } else {
                let error = result.unwrap_err();
                assert!(error.contains("307") && !error.contains(key));
            }
        }
    }

    #[test]
    fn validate_endpoints() {
        assert_eq!(
            chat_endpoint("http://localhost:11434/v1/").unwrap().path(),
            "/v1/chat/completions"
        );
        assert_eq!(
            chat_endpoint("https://example.org/chat/completions")
                .unwrap()
                .path(),
            "/chat/completions"
        );
        for bad in [
            "http://example.org",
            "file:///tmp",
            "https://user@host.example",
            "https://example.org?key=test",
        ] {
            assert!(chat_endpoint(bad).is_err());
        }
    }
}
