use thiserror::Error;

/// Every failure the core can report. `code()` gives a stable machine-readable tag.
#[derive(Debug, Error)]
pub enum CoreError {
    #[error("unknown command \"{0}\"")]
    UnknownCommand(String),

    #[error("bad arguments for \"{command}\": {message}")]
    BadArgs { command: String, message: String },

    #[error("{0}")]
    NotFound(String),

    #[error("{0}")]
    LoreMissing(String),

    #[error("{0}")]
    UserMissing(String),

    #[error("database error: {0}")]
    Db(#[from] rusqlite::Error),

    #[error("json error: {0}")]
    Json(#[from] serde_json::Error),

    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
}

impl CoreError {
    pub fn code(&self) -> &'static str {
        match self {
            CoreError::UnknownCommand(_) => "unknown_command",
            CoreError::BadArgs { .. } => "bad_args",
            CoreError::NotFound(_) => "not_found",
            CoreError::LoreMissing(_) => "lore_missing",
            CoreError::UserMissing(_) => "user_missing",
            CoreError::Db(_) => "db",
            CoreError::Json(_) => "json",
            CoreError::Io(_) => "io",
        }
    }

    pub(crate) fn bad(command: &str, message: impl Into<String>) -> Self {
        CoreError::BadArgs { command: command.to_string(), message: message.into() }
    }
}

pub type CoreResult<T> = Result<T, CoreError>;
