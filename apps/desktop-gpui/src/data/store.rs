//! One private directory per server. A snapshot and an ordered write log per
//! account. Replace files atomically so interrupted saves cannot truncate them.
use anyhow::{Context, Result};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{ErrorKind, Write},
    path::PathBuf,
};
use uuid::Uuid;

#[derive(Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub(super) struct Session {
    pub cookie: String,
    pub email: String,
}

pub(super) fn hash(s: &str) -> String {
    format!("{:x}", Sha256::digest(s.as_bytes()))
}

pub(crate) struct Store(PathBuf);

impl Store {
    pub fn new(root: PathBuf, origin: &str) -> Result<Self> {
        let dir = root.join(hash(origin));
        fs::create_dir_all(&dir)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&dir, fs::Permissions::from_mode(0o700))?;
        }
        Ok(Self(dir))
    }

    pub fn read<T: DeserializeOwned + Default>(&self, name: &str) -> Result<T> {
        match File::open(self.0.join(name)) {
            Ok(file) => serde_json::from_reader(file).context("Cannot decode Orbit's local data"),
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(T::default()),
            Err(e) => Err(e.into()),
        }
    }

    pub fn save<T: Serialize>(&self, name: &str, value: &T) -> Result<()> {
        fs::create_dir_all(&self.0)?;
        let temp = self.0.join(format!(".{}.tmp", Uuid::new_v4()));
        let mut opts = OpenOptions::new();
        opts.create_new(true).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut file = opts.open(&temp)?;
        let result = (|| -> Result<()> {
            file.write_all(&serde_json::to_vec(value)?)?;
            file.sync_all()?;
            fs::rename(&temp, self.0.join(name))?;
            Ok(())
        })();
        if result.is_err() {
            let _ = fs::remove_file(temp);
        }
        result
    }

    pub fn voice(&self, email: &str) -> Self {
        Self(
            self.0
                .join(format!("voice-{}", hash(&email.trim().to_lowercase()))),
        )
    }

    pub fn list(&self) -> Result<Vec<String>> {
        let files = match fs::read_dir(&self.0) {
            Ok(files) => files,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(e.into()),
        };
        files
            .map(|f| Ok(f?.file_name().to_string_lossy().into_owned()))
            .collect()
    }

    pub fn remove(&self, name: &str) -> Result<()> {
        match fs::remove_file(self.0.join(name)) {
            Err(e) if e.kind() != ErrorKind::NotFound => Err(e.into()),
            _ => Ok(()),
        }
    }

    pub fn draft(email: &str, key: &str) -> String {
        format!("draft-{}", hash(&format!("{email}:{key}")))
    }

    pub fn move_draft(&self, email: &str, old: &str, new: &str) -> Result<()> {
        let src = self.0.join(Self::draft(email, old));
        let dest = self.0.join(Self::draft(email, new));
        match fs::rename(src, dest) {
            Err(e) if e.kind() != ErrorKind::NotFound => Err(e.into()),
            _ => Ok(()),
        }
    }

    pub fn snapshot(email: &str) -> String {
        format!("bootstrap-{}", hash(email))
    }

    pub fn clear_snapshot(&self, email: &str) -> Result<()> {
        self.remove(&Self::snapshot(email))
    }

    pub fn clear_snapshots(&self) -> Result<()> {
        for entry in fs::read_dir(&self.0)? {
            let entry = entry?;
            if entry
                .file_name()
                .to_string_lossy()
                .starts_with("bootstrap-")
            {
                fs::remove_file(entry.path())?;
            }
        }
        Ok(())
    }
}
