//! On-demand, user-local Tectonic. All network locations, sizes, file names
//! and checksums are compiled into the desktop app, never accepted from IPC.
use super::{Result, Setup};
use flate2::read::GzDecoder;
use reqwest::{Client, Url, redirect::Policy};
use sha2::{Digest, Sha256};
use std::{
    env, fs,
    io::{self, Cursor, Read},
    path::{Path, PathBuf},
    time::Duration,
};

const VERSION: &str = "0.17.0";
const VERIFY: &str = "Tectonic 安装包校验失败，已停止安装";
const WRITE: &str = "无法保存排版工具，请检查本地存储空间和写入权限";
const MISSING: &str = "未找到排版工具 Tectonic，请在「设置 → 写作与引用」准备排版工具";
const INTERRUPTED: &str = "Tectonic 下载中断，请检查网络后重试";

// Archive digests from github.com/tectonic-typesetting/tectonic/releases/tag/tectonic@0.17.0.
// The second digest covers the sole executable inside each verified archive.
struct Release {
    target: &'static str,
    size: usize,
    sha256: &'static str,
    exe_size: u64,
    exe_sha256: &'static str,
}

const MAC_ARM: Release = Release {
    target: "aarch64-apple-darwin",
    size: 21_704_674,
    sha256: "a3f1cac7c5678f01661a92212f58480ae3b0634115d880dbc59e2953ded45667",
    exe_size: 53_998_928,
    exe_sha256: "b52b5a730e2b0b33087304f7720f649603953f270a6b1c88bb031e1ae01f7f9c",
};
const MAC_X64: Release = Release {
    target: "x86_64-apple-darwin",
    size: 21_790_177,
    sha256: "7c90ef5b6ddb1eb1937e4337add5237b79338e4b9676459fa91187d24d6cdf80",
    exe_size: 55_170_056,
    exe_sha256: "0d888b4cb5607830f33e4ede37e613c1d0b9251644c209ce78ae807c976637e4",
};
const WIN_X64: Release = Release {
    target: "x86_64-pc-windows-msvc",
    size: 21_060_223,
    sha256: "f61ce51f0b0ade1015b7de7ef368541c5424e9756ecbd0d7af97d6d48030845f",
    exe_size: 51_538_432,
    exe_sha256: "99ffcfdbf1ebf8bdda9e791942e3d06aedb12463fddc33f07de6f5211c8bf08d",
};

fn platform(os: &str, arch: &str) -> Option<&'static Release> {
    match (os, arch) {
        ("macos", "aarch64") => Some(&MAC_ARM),
        ("macos", "x86_64") => Some(&MAC_X64),
        ("windows", "x86_64") => Some(&WIN_X64),
        _ => None,
    }
}

fn allowed(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port_or_known_default() == Some(443)
        && url.username().is_empty()
        && url.password().is_none()
        && matches!(
            url.host_str(),
            Some(
                "github.com"
                    | "release-assets.githubusercontent.com"
                    | "objects.githubusercontent.com"
            )
        )
}

impl Release {
    fn exe(&self) -> &'static str {
        if self.target.ends_with("windows-msvc") {
            "tectonic.exe"
        } else {
            "tectonic"
        }
    }

    fn url(&self) -> String {
        let ext = if self.exe() == "tectonic.exe" {
            "zip"
        } else {
            "tar.gz"
        };
        format!(
            "https://github.com/tectonic-typesetting/tectonic/releases/download/tectonic%40{VERSION}/tectonic-{VERSION}-{}.{ext}",
            self.target
        )
    }

    fn directory(&self, root: &Path) -> PathBuf {
        root.join("tools")
            .join("tectonic")
            .join(VERSION)
            .join(self.target)
    }

    async fn download(&self, setup: &Setup<'_>) -> Result<Vec<u8>> {
        setup.progress("download", 0, self.size);
        let client = Client::builder()
            .user_agent(concat!("PaperMaker/", env!("CARGO_PKG_VERSION")))
            .https_only(true)
            .redirect(Policy::custom(|step| {
                if allowed(step.url()) && step.previous().len() < 4 {
                    step.follow()
                } else {
                    step.error("unexpected release redirect")
                }
            }))
            .connect_timeout(Duration::from_secs(15))
            .read_timeout(Duration::from_secs(40))
            .timeout(Duration::from_secs(420))
            .build()
            .map_err(|_| "无法初始化排版工具下载")?;
        let mut response = client
            .get(self.url())
            .send()
            .await
            .map_err(|_| "无法连接 GitHub 下载 Tectonic，请检查网络后重试")?;
        if response.status() != reqwest::StatusCode::OK {
            return Err(format!(
                "Tectonic 下载失败（HTTP {}），请稍后重试",
                response.status().as_u16()
            ));
        }
        if response
            .content_length()
            .is_some_and(|n| n != self.size as u64)
        {
            return Err(VERIFY.into());
        }
        let mut bytes = Vec::with_capacity(self.size);
        let mut last = 0;
        while let Some(chunk) = response.chunk().await.map_err(|_| INTERRUPTED)? {
            if chunk.len() > self.size - bytes.len() {
                return Err(VERIFY.into());
            }
            bytes.extend_from_slice(&chunk);
            if bytes.len() - last >= self.size / 100 || bytes.len() == self.size {
                last = bytes.len();
                setup.progress("download", last, self.size);
            }
        }
        if bytes.len() != self.size {
            return Err(INTERRUPTED.into());
        }
        Ok(bytes)
    }

    fn valid(&self, path: &Path) -> bool {
        let Ok(meta) = fs::symlink_metadata(path) else {
            return false;
        };
        if !meta.is_file() || meta.len() != self.exe_size {
            return false;
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if meta.permissions().mode() & 0o100 == 0 {
                return false;
            }
        }
        let Ok(mut file) = fs::File::open(path) else {
            return false;
        };
        let mut hash = Sha256::new();
        let mut buf = [0u8; 65536];
        loop {
            match file.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => hash.update(&buf[..n]),
                Err(_) => return false,
            }
        }
        hex::encode(hash.finalize()) == self.exe_sha256
    }

    // Extract only the expected regular file to a newly created file. Archive
    // paths, permissions, symlinks and directories never reach the filesystem.
    fn extract(&self, archive: &[u8], out: &mut fs::File) -> Result<()> {
        let mut copy = |reader: &mut dyn Read| -> Result<()> {
            let n = io::copy(&mut reader.take(self.exe_size + 1), out).map_err(|_| WRITE)?;
            if n != self.exe_size {
                return Err(VERIFY.into());
            }
            Ok(())
        };
        if self.exe() == "tectonic.exe" {
            let mut zip = zip::ZipArchive::new(Cursor::new(archive)).map_err(|_| VERIFY)?;
            if zip.len() != 1 {
                return Err(VERIFY.into());
            }
            let mut entry = zip.by_index(0).map_err(|_| VERIFY)?;
            if entry.name().map_err(|_| VERIFY)? != self.exe()
                || !entry.is_file()
                || entry.is_symlink()
                || entry.size() != self.exe_size
            {
                return Err(VERIFY.into());
            }
            copy(&mut entry)
        } else {
            let mut tar = tar::Archive::new(GzDecoder::new(archive));
            let mut files = tar.entries().map_err(|_| VERIFY)?;
            let mut entry = files.next().ok_or(VERIFY)?.map_err(|_| VERIFY)?;
            if entry.path_bytes().as_ref() != self.exe().as_bytes()
                || !entry.header().entry_type().is_file()
                || entry.size() != self.exe_size
            {
                return Err(VERIFY.into());
            }
            copy(&mut entry)?;
            if files.next().is_some() {
                return Err(VERIFY.into());
            }
            Ok(())
        }
    }

    fn install(&self, root: &Path, archive: &[u8], setup: &Setup<'_>) -> Result<PathBuf> {
        setup.check()?;
        setup.progress("verify", 0, 0);
        if archive.len() != self.size || hex::encode(Sha256::digest(archive)) != self.sha256 {
            return Err(VERIFY.into());
        }
        let dir = self.directory(root);
        fs::create_dir_all(&dir).map_err(|_| WRITE)?;
        let mut staging = tempfile::NamedTempFile::new_in(&dir).map_err(|_| WRITE)?;
        self.extract(archive, staging.as_file_mut())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            staging
                .as_file()
                .set_permissions(fs::Permissions::from_mode(0o700))
                .map_err(|_| WRITE)?;
        }
        staging.as_file().sync_all().map_err(|_| WRITE)?;
        if !self.valid(staging.path()) {
            return Err(VERIFY.into());
        }
        setup.check()?;
        let path = dir.join(self.exe());
        if staging.persist(&path).is_err() && !self.valid(&path) {
            return Err(WRITE.into());
        }
        Ok(path)
    }
}

#[derive(Clone, Copy, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub origin: &'static str,
    pub download_bytes: usize,
    pub version: &'static str,
}

pub(super) fn inspect(system: Option<PathBuf>, root: &Path) -> (Option<PathBuf>, Status) {
    let mut status = Status {
        origin: "system",
        download_bytes: 0,
        version: VERSION,
    };
    if system.is_some() {
        return (system, status);
    }
    let Some(release) = platform(env::consts::OS, env::consts::ARCH) else {
        status.origin = "unsupported";
        return (None, status);
    };
    let path = release.directory(root).join(release.exe());
    if release.valid(&path) {
        status.origin = "managed";
        return (Some(path), status);
    }
    status.origin = "missing";
    status.download_bytes = release.size;
    (None, status)
}

// Invoked only by the separate preparation command after user consent.
pub(super) fn install(setup: &Setup<'_>) -> Result<PathBuf> {
    let release = platform(env::consts::OS, env::consts::ARCH)
        .ok_or("当前平台需手动安装 Tectonic 排版工具")?;
    if !setup.allow_engine_download {
        return Err(MISSING.into());
    }
    // This runs on the blocking pool. Poll cancellation even while DNS,
    // redirects or network reads are waiting, dropping the in-flight future.
    let bytes = tauri::async_runtime::block_on(async {
        let mut download = Box::pin(release.download(setup));
        loop {
            setup.check()?;
            if let Ok(result) =
                tokio::time::timeout(Duration::from_millis(125), &mut download).await
            {
                break result;
            }
        }
    })?;
    release.install(setup.root, &bytes, setup)
}

#[cfg(test)]
pub(super) fn check_archives(folder: &Path, setup: &Setup<'_>) -> PathBuf {
    for release in [&MAC_ARM, &MAC_X64, &WIN_X64] {
        let url = release.url();
        let name = url.rsplit('/').next().unwrap();
        let bytes = fs::read(folder.join(name)).unwrap();
        let file = release.install(setup.root, &bytes, setup).unwrap();
        assert!(release.valid(&file));
        println!("Verified {name} and installed executable hash");
    }
    inspect(None, setup.root).0.unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicBool;

    #[test]
    fn only_known_releases_and_redirects_are_accepted() {
        assert_eq!(platform("macos", "aarch64").unwrap().exe(), "tectonic");
        assert_eq!(platform("macos", "x86_64").unwrap().target, MAC_X64.target);
        assert_eq!(platform("windows", "x86_64").unwrap().exe(), "tectonic.exe");
        assert!(platform("windows", "aarch64").is_none());
        for r in [&MAC_ARM, &MAC_X64, &WIN_X64] {
            assert!(allowed(&Url::parse(&r.url()).unwrap()));
            assert_eq!(hex::decode(r.sha256).unwrap().len(), 32);
            assert_eq!(hex::decode(r.exe_sha256).unwrap().len(), 32);
        }
        for url in [
            "http://github.com/a",
            "https://github.com.example.org/b",
            "https://user@github.com/",
            "https://github.com:9443/",
            "https://127.0.0.1/",
        ] {
            assert!(!allowed(&Url::parse(url).unwrap()))
        }
    }

    #[test]
    fn rejects_incomplete_downloads_and_leaves_existing_tools_untouched() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let setup = Setup {
            root,
            stop: &AtomicBool::new(false),
            allow_engine_download: false,
            send: &|_| {},
        };
        assert!(install(&setup).is_err());
        assert_eq!(fs::read_dir(root).unwrap().count(), 0);
        let dir = MAC_ARM.directory(root);
        fs::create_dir_all(&dir).unwrap();
        let old = dir.join("tectonic");
        fs::write(&old, b"old").unwrap();
        assert!(!MAC_ARM.valid(&old));
        assert_eq!(
            MAC_ARM.install(root, b"truncated", &setup).unwrap_err(),
            VERIFY
        );
        assert_eq!(
            MAC_ARM
                .install(root, &vec![0; MAC_ARM.size], &setup)
                .unwrap_err(),
            VERIFY
        );
        assert_eq!(fs::read(&old).unwrap(), b"old");
        assert_eq!(fs::read_dir(dir).unwrap().count(), 1);
        let stopped = Setup {
            stop: &AtomicBool::new(true),
            allow_engine_download: true,
            ..setup
        };
        assert_eq!(
            WIN_X64.install(root, b"", &stopped).unwrap_err(),
            super::super::setup::CANCELLED
        );
    }

    #[test]
    fn archive_entry_must_match_the_single_expected_executable() {
        use std::io::Write;
        let installed = tempfile::tempdir().unwrap();
        let mut out = tempfile::tempfile_in(installed.path()).unwrap();
        let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
        writer
            .start_file("unrelated.exe", zip::write::SimpleFileOptions::default())
            .unwrap();
        writer.write_all(b"not a program").unwrap();
        let wrong = writer.finish().unwrap().into_inner();
        assert_eq!(WIN_X64.extract(&wrong, &mut out).unwrap_err(), VERIFY);
        assert_eq!(out.metadata().unwrap().len(), 0);
        assert_eq!(MAC_ARM.extract(b"not a tar", &mut out).unwrap_err(), VERIFY);
    }
}
