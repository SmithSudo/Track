use serde::Serialize;
use study_core::error::CoreError;

/// Serializable IPC error payload returned by Tauri commands.
#[derive(Debug, Clone, Serialize)]
pub struct ApiError {
    pub code: &'static str,
    pub field: Option<&'static str>,
    pub message: String,
}

impl ApiError {
    /// Constructs an `INTERNAL` error without leaking internal details unless logged.
    pub fn internal(message: impl Into<String>) -> Self {
        Self {
            code: "INTERNAL",
            field: None,
            message: message.into(),
        }
    }
}

impl From<CoreError> for ApiError {
    fn from(err: CoreError) -> Self {
        match err {
            CoreError::Validation { field, message } => Self {
                code: "VALIDATION",
                field: Some(field),
                message,
            },
            CoreError::NotFound { .. } => Self {
                code: "NOT_FOUND",
                field: None,
                message: err.to_string(),
            },
            CoreError::Conflict(message) => Self {
                code: "CONFLICT",
                field: None,
                message,
            },
            CoreError::Database(db_err) => {
                tracing::error!(error = %db_err, "SQLite error mapped to ApiError::INTERNAL");
                Self {
                    code: "INTERNAL",
                    field: None,
                    message: "an internal database error occurred".to_string(),
                }
            }
            CoreError::Io(io_err) => {
                tracing::error!(error = %io_err, "I/O error mapped to ApiError::INTERNAL");
                Self {
                    code: "INTERNAL",
                    field: None,
                    message: "an internal I/O error occurred".to_string(),
                }
            }
        }
    }
}
