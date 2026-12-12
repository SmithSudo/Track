use std::sync::{Mutex, MutexGuard};

use chrono::{DateTime, FixedOffset, Local, LocalResult, NaiveDate, NaiveTime, TimeZone, Utc};

use crate::domain::UtcTimestamp;

/// Deterministic time and local-timezone boundary source injected into services and repositories.
pub trait Clock: Send + Sync {
    fn now_utc(&self) -> UtcTimestamp;
    fn local_today(&self) -> NaiveDate;

    /// Returns half-open `[day_start_utc, next_day_start_utc)` bounds for a local civil date.
    fn local_day_utc_bounds(&self, date: NaiveDate) -> (UtcTimestamp, UtcTimestamp);

    fn duration_until_next_local_midnight(&self) -> std::time::Duration;
}

/// Resolves local midnight (`00:00:00`) in `tz` using deterministic DST tie-breaking:
/// - `Single(dt)` -> `dt`
/// - `Ambiguous(earliest, _)` -> `earliest`
/// - `None` (spring-forward gap at 00:00) -> advance minute-by-minute until the first valid instant.
pub fn resolve_midnight_in_tz<Tz: TimeZone>(tz: &Tz, date: NaiveDate) -> UtcTimestamp {
    let midnight_naive = date.and_time(NaiveTime::MIN);
    match tz.from_local_datetime(&midnight_naive) {
        LocalResult::Single(dt) => UtcTimestamp::from_datetime(dt.with_timezone(&Utc)),
        LocalResult::Ambiguous(earliest, _) => {
            UtcTimestamp::from_datetime(earliest.with_timezone(&Utc))
        }
        LocalResult::None => {
            for minutes in 1..=(24 * 60) {
                let candidate = midnight_naive + chrono::Duration::minutes(minutes);
                match tz.from_local_datetime(&candidate) {
                    LocalResult::Single(dt) => {
                        return UtcTimestamp::from_datetime(dt.with_timezone(&Utc));
                    }
                    LocalResult::Ambiguous(earliest, _) => {
                        return UtcTimestamp::from_datetime(earliest.with_timezone(&Utc));
                    }
                    LocalResult::None => continue,
                }
            }
            UtcTimestamp::from_datetime(midnight_naive.and_utc())
        }
    }
}

fn duration_until_bound(now: UtcTimestamp, next_midnight: UtcTimestamp) -> std::time::Duration {
    next_midnight
        .as_datetime()
        .signed_duration_since(now.as_datetime())
        .to_std()
        .unwrap_or(std::time::Duration::ZERO)
}

/// Production `Clock` backed by the host OS clock and local timezone.
#[derive(Debug, Default, Clone, Copy)]
pub struct SystemClock;

impl Clock for SystemClock {
    fn now_utc(&self) -> UtcTimestamp {
        UtcTimestamp::from_datetime(Utc::now())
    }

    fn local_today(&self) -> NaiveDate {
        Local::now().date_naive()
    }

    fn local_day_utc_bounds(&self, date: NaiveDate) -> (UtcTimestamp, UtcTimestamp) {
        let start = resolve_midnight_in_tz(&Local, date);
        let next_date = date.succ_opt().unwrap_or(date);
        let end = resolve_midnight_in_tz(&Local, next_date);
        (start, end)
    }

    fn duration_until_next_local_midnight(&self) -> std::time::Duration {
        let now = self.now_utc();
        let today = self.local_today();
        let (_, next_midnight) = self.local_day_utc_bounds(today);
        duration_until_bound(now, next_midnight)
    }
}

#[derive(Debug, Clone, Copy)]
struct FixedClockState {
    offset: FixedOffset,
    now_utc: DateTime<Utc>,
}

/// Deterministic `Clock` for unit, integration, and CLI tests.
#[derive(Debug)]
pub struct FixedClock {
    state: Mutex<FixedClockState>,
}

impl FixedClock {
    /// Creates a `FixedClock` initialized to `now_utc` and fixed timezone `offset`.
    pub fn new(now_utc: DateTime<Utc>, offset: FixedOffset) -> Self {
        Self {
            state: Mutex::new(FixedClockState { offset, now_utc }),
        }
    }

    /// Replaces the current UTC instant.
    pub fn set_utc(&self, now_utc: DateTime<Utc>) {
        self.lock_state().now_utc = now_utc;
    }

    /// Advances the current UTC instant by `duration`.
    pub fn advance(&self, duration: chrono::Duration) {
        let mut guard = self.lock_state();
        guard.now_utc += duration;
    }

    fn lock_state(&self) -> MutexGuard<'_, FixedClockState> {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

impl Clock for FixedClock {
    fn now_utc(&self) -> UtcTimestamp {
        let guard = self.lock_state();
        UtcTimestamp::from_datetime(guard.now_utc)
    }

    fn local_today(&self) -> NaiveDate {
        let guard = self.lock_state();
        guard.now_utc.with_timezone(&guard.offset).date_naive()
    }

    fn local_day_utc_bounds(&self, date: NaiveDate) -> (UtcTimestamp, UtcTimestamp) {
        let offset = self.lock_state().offset;
        let start = resolve_midnight_in_tz(&offset, date);
        let next_date = date.succ_opt().unwrap_or(date);
        let end = resolve_midnight_in_tz(&offset, next_date);
        (start, end)
    }

    fn duration_until_next_local_midnight(&self) -> std::time::Duration {
        let (now, today, offset) = {
            let guard = self.lock_state();
            (
                UtcTimestamp::from_datetime(guard.now_utc),
                guard.now_utc.with_timezone(&guard.offset).date_naive(),
                guard.offset,
            )
        };
        let next_date = today.succ_opt().unwrap_or(today);
        let next_midnight = resolve_midnight_in_tz(&offset, next_date);
        duration_until_bound(now, next_midnight)
    }
}

#[cfg(test)]
mod tests {
    use chrono::NaiveDateTime;

    use super::*;

    /// Test timezone simulating a spring-forward gap (`00:00..01:00` nonexistent on `gap_date`)
    /// and a fall-back ambiguity (`00:00..01:00` repeated on `ambiguous_date`).
    #[derive(Clone, Copy)]
    struct SyntheticDstTz {
        gap_date: NaiveDate,
        ambiguous_date: NaiveDate,
    }

    impl TimeZone for SyntheticDstTz {
        type Offset = FixedOffset;

        fn from_offset(offset: &Self::Offset) -> Self {
            let _ = offset;
            Self {
                gap_date: NaiveDate::from_ymd_opt(2026, 3, 8).unwrap(),
                ambiguous_date: NaiveDate::from_ymd_opt(2026, 11, 1).unwrap(),
            }
        }

        fn offset_from_local_date(&self, _local: &NaiveDate) -> LocalResult<Self::Offset> {
            LocalResult::Single(FixedOffset::east_opt(0).unwrap())
        }

        fn offset_from_local_datetime(&self, local: &NaiveDateTime) -> LocalResult<Self::Offset> {
            let date = local.date();
            let time = local.time();
            let winter = FixedOffset::west_opt(5 * 3600).unwrap();
            let summer = FixedOffset::west_opt(4 * 3600).unwrap();

            if date == self.gap_date && time < NaiveTime::from_hms_opt(1, 0, 0).unwrap() {
                LocalResult::None
            } else if date == self.gap_date {
                LocalResult::Single(summer)
            } else if date == self.ambiguous_date
                && time < NaiveTime::from_hms_opt(1, 0, 0).unwrap()
            {
                LocalResult::Ambiguous(summer, winter)
            } else {
                LocalResult::Single(winter)
            }
        }

        fn offset_from_utc_date(&self, _utc: &NaiveDate) -> Self::Offset {
            FixedOffset::west_opt(5 * 3600).unwrap()
        }

        fn offset_from_utc_datetime(&self, _utc: &NaiveDateTime) -> Self::Offset {
            FixedOffset::west_opt(5 * 3600).unwrap()
        }
    }

    #[test]
    fn resolve_midnight_in_tz_handles_normal_ambiguous_and_spring_forward_gap() {
        let tz = SyntheticDstTz {
            gap_date: NaiveDate::from_ymd_opt(2026, 3, 8).unwrap(),
            ambiguous_date: NaiveDate::from_ymd_opt(2026, 11, 1).unwrap(),
        };

        // Normal day at UTC-5: 00:00 local == 05:00 UTC.
        let normal = resolve_midnight_in_tz(&tz, NaiveDate::from_ymd_opt(2026, 1, 15).unwrap());
        assert_eq!(normal.to_fixed_string(), "2026-01-15T05:00:00.000Z");

        // Spring-forward gap 00:00..01:00 on 2026-03-08: advances to 01:00 UTC-4 == 05:00 UTC.
        let gap = resolve_midnight_in_tz(&tz, tz.gap_date);
        assert_eq!(gap.to_fixed_string(), "2026-03-08T05:00:00.000Z");

        // Fall-back ambiguity on 2026-11-01: selects earliest (UTC-4) -> 04:00 UTC.
        let ambiguous = resolve_midnight_in_tz(&tz, tz.ambiguous_date);
        assert_eq!(ambiguous.to_fixed_string(), "2026-11-01T04:00:00.000Z");
    }

    #[test]
    fn fixed_offset_day_rollover_and_advance_across_local_midnight() {
        // UTC+05:30: 2026-12-10T18:29:00Z is 2026-12-10T23:59:00+05:30.
        let offset = FixedOffset::east_opt(5 * 3600 + 30 * 60).unwrap();
        let initial_utc = Utc.with_ymd_and_hms(2026, 12, 10, 18, 29, 0).unwrap();
        let clock = FixedClock::new(initial_utc, offset);

        assert_eq!(
            clock.local_today(),
            NaiveDate::from_ymd_opt(2026, 12, 10).unwrap()
        );
        assert_eq!(
            clock.duration_until_next_local_midnight(),
            std::time::Duration::from_secs(60)
        );

        let (day_start, day_end) = clock.local_day_utc_bounds(clock.local_today());
        assert_eq!(day_start.to_fixed_string(), "2026-12-09T18:30:00.000Z");
        assert_eq!(day_end.to_fixed_string(), "2026-12-10T18:30:00.000Z");

        // Advance 2 minutes -> 2026-12-10T18:31:00Z == 2026-12-11T00:01:00+05:30.
        clock.advance(chrono::Duration::minutes(2));
        assert_eq!(
            clock.local_today(),
            NaiveDate::from_ymd_opt(2026, 12, 11).unwrap()
        );
        assert_eq!(
            clock.now_utc().to_fixed_string(),
            "2026-12-10T18:31:00.000Z"
        );

        clock.set_utc(Utc.with_ymd_and_hms(2026, 12, 11, 0, 0, 0).unwrap());
        assert_eq!(
            clock.now_utc().to_fixed_string(),
            "2026-12-11T00:00:00.000Z"
        );
    }
}
