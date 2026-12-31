use crate::{Result, chat_endpoint, mineru};
use serde::{Deserialize, Serialize};

// One saved connection per service for this app. Bind its secret to the complete
// normalized endpoint, including the path, instead of trusting a URL read from localStorage.
#[derive(Serialize, Deserialize)]
struct Credential {
    endpoint: String,
    key: String,
}

impl Credential {
    fn for_endpoint(self, url: &reqwest::Url) -> Result<String> {
        if self.endpoint != url.as_str() || self.key.trim().is_empty() {
            return Err("已保存的密钥与接口不匹配，请在设置中重新填写。".into());
        }
        Ok(self.key)
    }
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
mod system {
    use super::*;
    use keyring::v1::{Entry, Error};

    fn entry(account: &str) -> Result<Entry> {
        Entry::new("com.wqlt.papermaker.demo", account)
            .map_err(|_| "系统凭据存储不可用，请仅在本次运行中使用密钥。".into())
    }

    pub(super) fn save(account: &str, value: Option<Credential>) -> Result<()> {
        let entry = entry(account)?;
        if let Some(value) = value {
            let text = serde_json::to_string(&value).map_err(|_| "无法保存密钥。")?;
            entry
                .set_password(&text)
                .map_err(|_| "无法保存到系统凭据，请检查权限或取消勾选记住密钥。".into())
        } else {
            match entry.delete_credential() {
                Ok(()) | Err(Error::NoEntry) => Ok(()),
                Err(_) => Err("无法删除系统中保存的密钥，请检查权限后重试。".into()),
            }
        }
    }

    pub(super) fn read(account: &str) -> Result<Credential> {
        let text = entry(account)?
            .get_password()
            .map_err(|_| "无法读取已保存的密钥，请检查系统权限或在设置中重新填写。")?;
        serde_json::from_str(&text).map_err(|_| "密钥记录不可用，请在设置中重新填写。".into())
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
mod system {
    use super::*;
    pub(super) fn save(_: &str, _: Option<Credential>) -> Result<()> {
        Err("此平台暂不支持系统凭据。".into())
    }
    pub(super) fn read(_: &str) -> Result<Credential> {
        Err("此平台暂不支持系统凭据。".into())
    }
}

async fn save_for(account: &'static str, endpoint: String, key: Option<String>) -> Result<()> {
    let value = match key {
        Some(key) if key.trim().is_empty() || key.contains(['\r', '\n']) => {
            return Err("请填写有效的密钥。".into());
        }
        Some(key) => Some(Credential { endpoint, key }),
        None => None,
    };
    tauri::async_runtime::spawn_blocking(move || system::save(account, value))
        .await
        .map_err(|_| "无法更新系统凭据。")?
}

async fn read_for(account: &'static str, url: &reqwest::Url) -> Result<String> {
    tauri::async_runtime::spawn_blocking(move || system::read(account))
        .await
        .map_err(|_| "无法读取系统凭据。")??
        .for_endpoint(url)
}

#[tauri::command]
pub async fn save_model_key(base: String, key: Option<String>) -> Result<()> {
    let endpoint = chat_endpoint(&base)?.to_string();
    save_for("chat-completions", endpoint, key).await
}

pub async fn for_chat(url: &reqwest::Url) -> Result<String> {
    read_for("chat-completions", url).await
}

#[tauri::command]
pub async fn save_mineru_key(base: String, provider: String, key: Option<String>) -> Result<()> {
    let endpoint = mineru::mineru_endpoint(&base, &provider)?.to_string();
    let key = if provider == "cloud" {
        key.as_deref().map(mineru::cloud_token).transpose()?.map(str::to_owned)
    } else {
        key
    };
    save_for("mineru-api", endpoint, key).await
}

pub async fn for_mineru(url: &reqwest::Url) -> Result<String> {
    read_for("mineru-api", url).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remembered_key_is_bound_to_exact_chat_destination() {
        let original = chat_endpoint("https://service.example/team-a/v1/").unwrap();
        let saved = || Credential {
            endpoint: original.to_string(),
            key: "test-only".into(),
        };
        let same = chat_endpoint("https://service.example/team-a/v1/chat/completions").unwrap();
        assert_eq!(saved().for_endpoint(&same).unwrap(), "test-only");
        for other in [
            "https://service.example/team-b/v1",
            "https://service.example:1234/team-a/v1",
            "https://other.example/team-a/v1",
            "http://localhost/team-a/v1",
        ] {
            let error = saved()
                .for_endpoint(&chat_endpoint(other).unwrap())
                .unwrap_err();
            assert!(!error.contains("test-only"));
        }
    }

    #[test]
    fn mineru_key_is_bound_to_normalized_destination() {
        let cloud = mineru::mineru_endpoint("https://mineru.net/", "cloud").unwrap();
        let same = mineru::mineru_endpoint("https://mineru.net/api/v4", "cloud").unwrap();
        let saved = Credential {
            endpoint: cloud.to_string(),
            key: "token-only".into(),
        };
        assert_eq!(saved.for_endpoint(&same).unwrap(), "token-only");
    }
}
