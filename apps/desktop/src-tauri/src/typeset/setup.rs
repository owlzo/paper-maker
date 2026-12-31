use super::{COMPILING, Result, engine, executable, resources::Profile};
use serde::Serialize;
use std::{
    path::Path,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};
use tauri::{Manager, ipc::Channel};

pub(super) const BUSY: &str = "上一份稿件还在排版，请稍后重试";
pub(super) const CANCELLED: &str = "已取消排版准备";
static ACTIVE: Mutex<Option<(String, Arc<AtomicBool>)>> = Mutex::new(None);

#[derive(Clone, Serialize)]
pub struct Progress {
    pub stage: &'static str,
    pub completed: usize,
    pub total: usize,
}

pub(super) struct Setup<'a> {
    pub root: &'a Path,
    pub allow_engine_download: bool,
    pub stop: &'a AtomicBool,
    pub send: &'a dyn Fn(Progress),
}

impl Setup<'_> {
    pub fn check(&self) -> Result<()> {
        if self.stop.load(Ordering::Relaxed) {
            Err(CANCELLED.into())
        } else {
            Ok(())
        }
    }
    pub fn progress(&self, stage: &'static str, completed: usize, total: usize) {
        (self.send)(Progress {
            stage,
            completed,
            total,
        })
    }
}

struct Active(Arc<AtomicBool>);
impl Active {
    fn start(request_id: String) -> Result<Self> {
        if request_id.is_empty() || request_id.len() > 128 {
            return Err("无效的排版准备请求".into());
        }
        let mut active = ACTIVE.lock().map_err(|_| BUSY)?;
        if active.is_some() {
            return Err("排版工具正在准备中".into());
        }
        let stop = Arc::new(AtomicBool::new(false));
        *active = Some((request_id, stop.clone()));
        Ok(Self(stop))
    }
}

impl Drop for Active {
    fn drop(&mut self) {
        if let Ok(mut current) = ACTIVE.lock() {
            *current = None
        }
    }
}

#[tauri::command]
pub fn cancel_pdf_setup(request_id: String) {
    if let Ok(current) = ACTIVE.lock()
        && let Some((id, flag)) = &*current
        && id == &request_id
    {
        flag.store(true, Ordering::Relaxed);
    }
}

pub(super) fn tools_root(app: &tauri::AppHandle) -> Result<std::path::PathBuf> {
    app.path()
        .app_local_data_dir()
        .map_err(|_| "无法获取排版工具目录".into())
}

// Passive status checks never install, launch a program or contact the network.
#[tauri::command]
pub async fn pdf_tool_status(app: tauri::AppHandle) -> Result<engine::Status> {
    let root = tools_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || engine::inspect(executable(), &root).1)
        .await
        .map_err(|_| "无法检查排版工具".into())
}

// Deliberately separate from compile_paper. No document text, image bytes,
// command line, download URL or local file path can enter this command.
#[tauri::command]
pub async fn prepare_pdf_tools(
    app: tauri::AppHandle,
    template: String,
    chinese: bool,
    download_engine: bool,
    request_id: String,
    on_progress: Channel<Progress>,
) -> Result<engine::Status> {
    let profile = Profile::new(&template, chinese)?;
    let root = tools_root(&app)?;
    let active = Active::start(request_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = COMPILING.try_lock().map_err(|_| BUSY)?;
        let setup = Setup {
            root: &root,
            stop: &active.0,
            allow_engine_download: download_engine,
            send: &|progress| {
                let _ = on_progress.send(progress);
            },
        };
        setup.check()?;
        let (found, mut status) = engine::inspect(executable(), &root);
        let binary = match found {
            Some(path) => path,
            None => {
                let path = engine::install(&setup)?;
                status.origin = "managed";
                status.download_bytes = 0;
                path
            }
        };
        profile.prepare(&binary, &setup)?;
        Ok(status)
    })
    .await
    .map_err(|_| "排版工具准备中断")?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_current_request_can_cancel_and_the_guard_releases_on_exit() {
        assert!(Active::start(String::new()).is_err());
        let first = Active::start("first".into()).unwrap();
        assert!(Active::start("second".into()).is_err());
        cancel_pdf_setup("old".into());
        assert!(!first.0.load(Ordering::Relaxed));
        cancel_pdf_setup("first".into());
        assert!(first.0.load(Ordering::Relaxed));
        drop(first);
        let second = Active::start("second".into()).unwrap();
        cancel_pdf_setup("first".into());
        assert!(!second.0.load(Ordering::Relaxed));
    }
}
