use std::fmt;

use chrono::{DateTime, NaiveDate, NaiveDateTime, SubsecRound, Utc};
use serde::{Deserialize, Deserializer, Serialize, Serializer};

use crate::error::CoreError;

/// Backlog track classification.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ItemCategory {
    Project,
    Skill,
    Topic,
}

impl ItemCategory {
    /// Returns the canonical lowercase SQLite string representation.
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Project => "project",
            Self::Skill => "skill",
            Self::Topic => "topic",
        }
    }

    /// Parses a category from its canonical snake_case identifier.
    pub fn parse(s: &str) -> Result<Self, CoreError> {
        match s {
            "project" => Ok(Self::Project),
            "skill" => Ok(Self::Skill),
            "topic" => Ok(Self::Topic),
            _ => Err(CoreError::Validation {
                field: "category",
                message: format!("invalid item category '{s}'; expected project, skill, or topic"),
            }),
        }
    }
}

/// Ephemeral Focus Window staging bucket.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FocusBucket {
    Now,
    Today,
}

impl FocusBucket {
    /// Returns the canonical lowercase SQLite string representation.
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Now => "now",
            Self::Today => "today",
        }
    }

    /// Parses a focus bucket from its canonical snake_case identifier.
    pub fn parse(s: &str) -> Result<Self, CoreError> {
        match s {
            "now" => Ok(Self::Now),
            "today" => Ok(Self::Today),
            _ => Err(CoreError::Validation {
                field: "bucket",
                message: format!("invalid focus bucket '{s}'; expected now or today"),
            }),
        }
    }
}

/// UTC instant truncated to millisecond precision and serialized in fixed 24-character RFC 3339 format.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct UtcTimestamp(DateTime<Utc>);

impl UtcTimestamp {
    /// Constructs a `UtcTimestamp` from a `DateTime<Utc>`, truncating sub-millisecond nanoseconds.
    pub fn from_datetime(dt: DateTime<Utc>) -> Self {
        Self(dt.trunc_subsecs(3))
    }

    /// Parses an exact 24-character UTC timestamp (`YYYY-MM-DDTHH:MM:SS.SSSZ`).
    pub fn parse_rfc3339_fixed(s: &str) -> Result<Self, CoreError> {
        let bytes = s.as_bytes();
        if bytes.len() != 24 || !s.is_ascii() {
            return Err(CoreError::Validation {
                field: "timestamp",
                message: format!(
                    "invalid UTC timestamp '{s}'; expected exact 24-char YYYY-MM-DDTHH:MM:SS.SSSZ"
                ),
            });
        }

        let separators_ok = bytes[4] == b'-'
            && bytes[7] == b'-'
            && bytes[10] == b'T'
            && bytes[13] == b':'
            && bytes[16] == b':'
            && bytes[19] == b'.'
            && bytes[23] == b'Z';

        let digits_ok = bytes
            .iter()
            .enumerate()
            .all(|(idx, b)| matches!(idx, 4 | 7 | 10 | 13 | 16 | 19 | 23) || b.is_ascii_digit());

        if !separators_ok || !digits_ok {
            return Err(CoreError::Validation {
                field: "timestamp",
                message: format!(
                    "invalid UTC timestamp '{s}'; expected exact 24-char YYYY-MM-DDTHH:MM:SS.SSSZ"
                ),
            });
        }

        let naive = NaiveDateTime::parse_from_str(&s[..23], "%Y-%m-%dT%H:%M:%S%.3f").map_err(
            |err| CoreError::Validation {
                field: "timestamp",
                message: format!("invalid UTC timestamp '{s}': {err}"),
            },
        )?;

        if chrono::Timelike::nanosecond(&naive) >= 1_000_000_000 {
            return Err(CoreError::Validation {
                field: "timestamp",
                message: format!("leap second not allowed in UTC timestamp '{s}'"),
            });
        }

        let ts = Self::from_datetime(naive.and_utc());
        if ts.to_fixed_string() != s {
            return Err(CoreError::Validation {
                field: "timestamp",
                message: format!("non-canonical UTC timestamp '{s}'"),
            });
        }

        Ok(ts)
    }

    /// Formats the timestamp as an exact 24-character UTC string (`%Y-%m-%dT%H:%M:%S%.3fZ`).
    pub fn to_fixed_string(&self) -> String {
        self.0.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
    }

    /// Formats the timestamp as a filename-safe UTC string (`%Y%m%dT%H%M%S%.3fZ`).
    pub fn to_compact_filename_string(&self) -> String {
        self.0.format("%Y%m%dT%H%M%S%.3fZ").to_string()
    }

    /// Returns the underlying `DateTime<Utc>` value (with millisecond precision).
    pub fn as_datetime(&self) -> DateTime<Utc> {
        self.0
    }
}

impl fmt::Display for UtcTimestamp {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.to_fixed_string())
    }
}

impl Serialize for UtcTimestamp {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        serializer.serialize_str(&self.to_fixed_string())
    }
}

impl<'de> Deserialize<'de> for UtcTimestamp {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let raw = String::deserialize(deserializer)?;
        Self::parse_rfc3339_fixed(&raw).map_err(serde::de::Error::custom)
    }
}

/// Three-state patch strictly for nullable columns (omitted vs explicit `null` vs value).
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub enum Patch<T> {
    #[default]
    Unchanged,
    Set(Option<T>),
}

/// Serde helper that distinguishes an explicit `null` (`Patch::Set(None)`) from a value (`Patch::Set(Some(v))`).
/// Omitted JSON keys fall back to `Patch::default()` (`Patch::Unchanged`) via `#[serde(default)]`.
pub fn deserialize_patch<'de, D, T>(deserializer: D) -> Result<Patch<T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer).map(Patch::Set)
}

/// Typed patch payload for updating a `study_items` row.
#[derive(Debug, Default, Clone, PartialEq, Eq, Deserialize)]
pub struct UpdateItemPatch {
    pub title: Option<String>,
    pub category: Option<ItemCategory>,
    pub priority: Option<u8>,
    #[serde(default, deserialize_with = "deserialize_patch")]
    pub deadline: Patch<NaiveDate>,
    #[serde(default, deserialize_with = "deserialize_patch")]
    pub notes: Patch<String>,
}

/// Trims Unicode whitespace and rejects empty titles before SQLite persistence.
pub fn validate_non_empty_title(field: &'static str, raw: &str) -> Result<String, CoreError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(CoreError::Validation {
            field,
            message: "must not be empty".to_string(),
        });
    }
    Ok(trimmed.to_string())
}

#[cfg(test)]
mod tests {
    use chrono::{TimeZone, Timelike};

    use super::*;

    #[test]
    fn utc_timestamp_truncates_sub_millisecond_nanos_and_formats_fixed_24_chars() {
        let dt = Utc
            .with_ymd_and_hms(2026, 12, 10, 17, 5, 9)
            .unwrap()
            + chrono::Duration::nanoseconds(123_987_654);
        let ts = UtcTimestamp::from_datetime(dt);

        let fixed = ts.to_fixed_string();
        assert_eq!(fixed.len(), 24);
        assert_eq!(fixed, "2026-12-10T17:05:09.123Z");
        assert_eq!(ts.to_compact_filename_string(), "20261210T170509.123Z");
        assert_eq!(
            ts.as_datetime().nanosecond(),
            123_000_000,
            "sub-millisecond precision must be truncated"
        );
    }

    #[test]
    fn utc_timestamp_rejects_non_24_char_or_non_z_formats() {
        let invalid_inputs = [
            "",
            "2026-12-10T17:05:09Z",
            "2026-12-10T17:05:09.12Z",
            "2026-12-10T17:05:09.1234Z",
            "2026-12-10T17:05:09.123+00:00",
            "2026-12-10T17:05:09.123z",
            "2026-12-10t17:05:09.123Z",
            "2026-12-10 17:05:09.123Z",
            "2026-13-10T17:05:09.123Z",
            "2026-12-10T24:00:00.000Z",
            "2026-12-10T17:05:60.000Z",
        ];

        for raw in invalid_inputs {
            assert!(
                UtcTimestamp::parse_rfc3339_fixed(raw).is_err(),
                "expected '{raw}' to be rejected"
            );
        }
    }

    #[test]
    fn utc_timestamp_lexicographical_order_matches_chronological_order() {
        let samples = [
            "2025-12-31T23:59:59.999Z",
            "2026-01-01T00:00:00.000Z",
            "2026-01-01T00:00:00.001Z",
            "2026-06-15T12:30:45.100Z",
            "2026-12-10T17:05:09.123Z",
        ];

        let parsed: Vec<UtcTimestamp> = samples
            .iter()
            .map(|s| UtcTimestamp::parse_rfc3339_fixed(s).unwrap())
            .collect();

        for window in parsed.windows(2) {
            assert!(window[0] < window[1]);
            assert!(window[0].to_fixed_string() < window[1].to_fixed_string());
        }
    }

    #[test]
    fn update_item_patch_distinguishes_omitted_null_and_value() {
        let empty: UpdateItemPatch = serde_json::from_str("{}").unwrap();
        assert_eq!(empty.title, None);
        assert_eq!(empty.category, None);
        assert_eq!(empty.priority, None);
        assert_eq!(empty.deadline, Patch::Unchanged);
        assert_eq!(empty.notes, Patch::Unchanged);

        let clear_deadline: UpdateItemPatch = serde_json::from_str(r#"{"deadline": null}"#).unwrap();
        assert_eq!(clear_deadline.deadline, Patch::Set(None));
        assert_eq!(clear_deadline.notes, Patch::Unchanged);

        let set_deadline: UpdateItemPatch =
            serde_json::from_str(r#"{"deadline": "2026-12-31"}"#).unwrap();
        assert_eq!(
            set_deadline.deadline,
            Patch::Set(Some(NaiveDate::from_ymd_opt(2026, 12, 31).unwrap()))
        );

        let null_title: UpdateItemPatch = serde_json::from_str(r#"{"title": null}"#).unwrap();
        assert_eq!(null_title.title, None);
    }

    #[test]
    fn validate_non_empty_title_rejects_ascii_and_unicode_whitespace() {
        for blank in ["", "   ", "\n\t\u{00A0}\u{2003}"] {
            let err = validate_non_empty_title("title", blank).unwrap_err();
            assert!(matches!(err, CoreError::Validation { field: "title", .. }));
        }

        assert_eq!(
            validate_non_empty_title("title", "  \u{00A0}Rust Ownership\u{2003}\n").unwrap(),
            "Rust Ownership"
        );
    }

    #[test]
    fn category_and_bucket_round_trip() {
        assert_eq!(ItemCategory::parse("project").unwrap(), ItemCategory::Project);
        assert_eq!(ItemCategory::Skill.as_str(), "skill");
        assert!(ItemCategory::parse("unknown").is_err());

        assert_eq!(FocusBucket::parse("now").unwrap(), FocusBucket::Now);
        assert_eq!(FocusBucket::Today.as_str(), "today");
        assert!(FocusBucket::parse("later").is_err());
    }
}
