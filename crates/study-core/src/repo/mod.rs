pub mod focus;
pub mod items;
pub mod sessions;
pub mod subtopics;

use chrono::NaiveDate;

use crate::domain::UtcTimestamp;
use crate::error::CoreError;

pub(crate) fn format_naive_date(date: NaiveDate) -> String {
    date.format("%Y-%m-%d").to_string()
}

pub(crate) fn parse_naive_date(field: &'static str, raw: &str) -> Result<NaiveDate, CoreError> {
    NaiveDate::parse_from_str(raw, "%Y-%m-%d").map_err(|err| CoreError::Validation {
        field,
        message: format!("invalid civil date '{raw}': {err}"),
    })
}

pub(crate) fn parse_opt_utc(raw: Option<String>) -> Result<Option<UtcTimestamp>, CoreError> {
    raw.map(|s| UtcTimestamp::parse_rfc3339_fixed(&s))
        .transpose()
}
