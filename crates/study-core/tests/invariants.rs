use chrono::{FixedOffset, NaiveDate, TimeZone, Utc};
use rusqlite::{params_from_iter, Connection};
use study_core::clock::{Clock, FixedClock};
use study_core::db::open_in_memory;
use study_core::domain::{FocusBucket, ItemCategory, Patch, UpdateItemPatch, UtcTimestamp};
use study_core::dto::{CreateItemInput, HistoryFilter, ItemFilter, ItemSort};
use study_core::error::CoreError;
use study_core::repo;
use study_core::service::{focus, items, sessions, subtopics};

fn fixed_clock_utc(year: i32, month: u32, day: u32, hour: u32, min: u32, sec: u32) -> FixedClock {
    let dt = Utc
        .with_ymd_and_hms(year, month, day, hour, min, sec)
        .unwrap();
    FixedClock::new(dt, FixedOffset::east_opt(0).unwrap())
}

fn create_basic_item(
    conn: &mut Connection,
    clock: &dyn Clock,
    title: &str,
    category: ItemCategory,
) -> i64 {
    items::create_item(
        conn,
        clock,
        CreateItemInput {
            title: title.to_string(),
            category,
            priority: 2,
            deadline: None,
            notes: None,
            initial_subtopics: Vec::new(),
        },
    )
    .unwrap()
    .data
    .id
}

fn explain_query_plan(
    conn: &Connection,
    sql: &str,
    params: &[rusqlite::types::Value],
) -> String {
    let eqp_sql = format!("EXPLAIN QUERY PLAN {sql}");
    let mut stmt = conn.prepare(&eqp_sql).unwrap();
    let details: Vec<String> = stmt
        .query_map(params_from_iter(params.iter()), |row| row.get::<_, String>(3))
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    details.join("\n")
}

#[test]
fn explain_query_plan_list_items_uses_index_no_temp_btree() {
    let clock = fixed_clock_utc(2026, 12, 10, 12, 0, 0);
    let conn = open_in_memory(&clock).unwrap();

    let filter = ItemFilter {
        category: Some(ItemCategory::Project),
        archived: false,
        completed: None,
    };
    let (sql, params) = repo::items::build_list_items_query(&filter, ItemSort::PriorityDeadline);
    let plan = explain_query_plan(&conn, &sql, &params);

    assert!(
        plan.contains("idx_items_list_by_category"),
        "expected idx_items_list_by_category in plan:\n{plan}"
    );
    assert!(
        !plan.contains("USE TEMP B-TREE FOR ORDER BY"),
        "unexpected temp B-tree sort in plan:\n{plan}"
    );
}

#[test]
fn explain_query_plan_daily_sessions_uses_ended_index() {
    let clock = fixed_clock_utc(2026, 12, 10, 12, 0, 0);
    let conn = open_in_memory(&clock).unwrap();

    let (day_start, day_end) = clock.local_day_utc_bounds(clock.local_today());
    let params = vec![
        rusqlite::types::Value::Text(day_start.to_fixed_string()),
        rusqlite::types::Value::Text(day_end.to_fixed_string()),
    ];
    let plan = explain_query_plan(&conn, repo::sessions::OVERLAPPING_SESSIONS_SQL, &params);

    assert!(
        plan.contains("idx_sessions_ended_started"),
        "expected idx_sessions_ended_started in plan:\n{plan}"
    );
    assert!(
        !plan.contains("SCAN study_sessions"),
        "unexpected full table scan in plan:\n{plan}"
    );
    assert_eq!(
        plan.matches("USING INDEX idx_sessions_ended_started").count(),
        2,
        "expected both UNION ALL branches to use idx_sessions_ended_started:\n{plan}"
    );
}

#[test]
fn manual_completion_does_not_resurrect_0_n_0() {
    let clock = fixed_clock_utc(2026, 12, 10, 12, 0, 0);
    let mut conn = open_in_memory(&clock).unwrap();
    let item_id = create_basic_item(&mut conn, &clock, "Rust Atomics", ItemCategory::Topic);

    let toggled = items::toggle_item_manual(&mut conn, &clock, item_id, true)
        .unwrap()
        .data;
    assert!(toggled.effective_completed);
    assert!(toggled.effective_completed_at.is_some());

    clock.advance(chrono::Duration::seconds(10));
    let after_add = subtopics::add_subtopic(&mut conn, &clock, item_id, "Memory Ordering".into())
        .unwrap()
        .data;
    assert_eq!(after_add.total_subtopics, 1);
    assert!(!after_add.effective_completed);
    assert_eq!(after_add.effective_completed_at, None);

    let detail = items::get_item_detail(&conn, &clock, item_id).unwrap();
    let sub_id = detail.subtopics[0].id;

    clock.advance(chrono::Duration::seconds(10));
    let after_delete = subtopics::delete_subtopic(&mut conn, &clock, sub_id)
        .unwrap()
        .data;
    assert_eq!(after_delete.total_subtopics, 0);
    assert!(!after_delete.effective_completed);
    assert_eq!(after_delete.effective_completed_at, None);
}

#[test]
fn toggle_item_manual_rejected_when_subtopics_exist() {
    let clock = fixed_clock_utc(2026, 12, 10, 12, 0, 0);
    let mut conn = open_in_memory(&clock).unwrap();
    let created = items::create_item(
        &mut conn,
        &clock,
        CreateItemInput {
            title: "Build Compiler".into(),
            category: ItemCategory::Project,
            priority: 3,
            deadline: None,
            notes: None,
            initial_subtopics: vec!["Lexer".into()],
        },
    )
    .unwrap()
    .data;

    let err = items::toggle_item_manual(&mut conn, &clock, created.id, true).unwrap_err();
    assert!(matches!(err, CoreError::Conflict(_)));
}

#[test]
fn sessions_trigger_rejects_mismatched_subtopic_and_survives_subtopic_delete() {
    let clock = fixed_clock_utc(2026, 12, 10, 12, 0, 0);
    let mut conn = open_in_memory(&clock).unwrap();

    let item_a = create_basic_item(&mut conn, &clock, "Item A", ItemCategory::Skill);
    let item_b = create_basic_item(&mut conn, &clock, "Item B", ItemCategory::Skill);
    subtopics::add_subtopic(&mut conn, &clock, item_b, "Subtopic B1".into()).unwrap();
    let sub_b = items::get_item_detail(&conn, &clock, item_b)
        .unwrap()
        .subtopics[0]
        .id;

    // Raw DB trigger must abort when subtopic_id belongs to a different item_id.
    let trigger_err = conn
        .execute(
            "INSERT INTO study_sessions (item_id, item_title, item_category, subtopic_id, started_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            (
                item_a,
                "Item A",
                "skill",
                sub_b,
                clock.now_utc().to_fixed_string(),
            ),
        )
        .unwrap_err();
    assert!(
        trigger_err
            .to_string()
            .contains("subtopic_id does not belong to item_id"),
        "unexpected trigger error: {trigger_err}"
    );

    // Start and stop a valid session on (item_b, sub_b).
    let active = sessions::start_session(&mut conn, &clock, item_b, Some(sub_b))
        .unwrap()
        .data;
    clock.advance(chrono::Duration::minutes(15));
    sessions::stop_session(&mut conn, &clock, active.id, Some("good progress".into())).unwrap();

    // Deleting sub_b nulls subtopic_id on the session without deleting the session or losing its title.
    subtopics::delete_subtopic(&mut conn, &clock, sub_b).unwrap();
    let detail_b = items::get_item_detail(&conn, &clock, item_b).unwrap();
    assert_eq!(detail_b.recent_sessions.len(), 1);
    assert_eq!(detail_b.recent_sessions[0].subtopic_id, None);
    assert_eq!(
        detail_b.recent_sessions[0].subtopic_title.as_deref(),
        Some("Subtopic B1")
    );
    assert_eq!(detail_b.recent_sessions[0].duration_secs, 900);

    // Start a second timer on item_b; deleting item_b while active is blocked with Conflict.
    let active_2 = sessions::start_session(&mut conn, &clock, item_b, None)
        .unwrap()
        .data;
    let active_delete_err = items::delete_item(&mut conn, item_b).unwrap_err();
    assert!(matches!(active_delete_err, CoreError::Conflict(_)));

    clock.advance(chrono::Duration::minutes(5));
    sessions::stop_session(&mut conn, &clock, active_2.id, None).unwrap();

    // Once idle, deleting item_b succeeds and preserves both recorded sessions in study history.
    items::delete_item(&mut conn, item_b).unwrap();
    assert!(matches!(
        items::get_item_detail(&conn, &clock, item_b).unwrap_err(),
        CoreError::NotFound {
            entity: "study_item",
            ..
        }
    ));

    let history = sessions::list_session_history(&conn, &clock, &HistoryFilter::default()).unwrap();
    assert_eq!(history.total_sessions, 2);
    assert_eq!(history.total_logged_secs, 1200);
    assert_eq!(history.today_logged_secs, 1200);
    assert!(history.sessions.iter().all(|s| s.item_id.is_none()));
    assert!(history.sessions.iter().all(|s| s.item_title == "Item B"));
    assert!(history
        .sessions
        .iter()
        .all(|s| s.item_category == ItemCategory::Skill));
    assert_eq!(
        history.sessions[1].subtopic_title.as_deref(),
        Some("Subtopic B1")
    );
}

#[test]
fn archive_blocked_while_timer_active_and_clears_focus_when_idle() {
    let clock = fixed_clock_utc(2026, 12, 10, 12, 0, 0);
    let mut conn = open_in_memory(&clock).unwrap();

    let item_id = create_basic_item(&mut conn, &clock, "OS Kernel", ItemCategory::Project);
    focus::stage_for_focus(&mut conn, &clock, item_id, None, FocusBucket::Now).unwrap();
    let active = sessions::start_session(&mut conn, &clock, item_id, None)
        .unwrap()
        .data;

    let err = items::archive_item(&mut conn, &clock, item_id, true).unwrap_err();
    assert!(matches!(err, CoreError::Conflict(_)));

    clock.advance(chrono::Duration::minutes(5));
    sessions::stop_session(&mut conn, &clock, active.id, None).unwrap();

    let archived_outcome = items::archive_item(&mut conn, &clock, item_id, true).unwrap();
    assert!(archived_outcome.data.is_archived);
    assert!(archived_outcome.effects.focus_changed);

    let queue = focus::get_focus_queue(&conn, &clock).unwrap();
    assert!(queue.now.is_empty());
    assert!(queue.today.is_empty());
}

#[test]
fn session_guards_reject_closed_sessions_and_invalid_trim_bounds() {
    let clock = fixed_clock_utc(2026, 12, 10, 12, 0, 0);
    let mut conn = open_in_memory(&clock).unwrap();
    let item_id = create_basic_item(&mut conn, &clock, "Algorithms", ItemCategory::Topic);

    let active = sessions::start_session(&mut conn, &clock, item_id, None)
        .unwrap()
        .data;
    clock.advance(chrono::Duration::minutes(30));

    // Invalid trim bounds while active: before started_at and in the future.
    let before_start = UtcTimestamp::from_datetime(
        active.started_at.as_datetime() - chrono::Duration::seconds(1),
    );
    let err_before =
        sessions::trim_active_session(&mut conn, &clock, active.id, before_start, None)
            .unwrap_err();
    assert!(matches!(
        err_before,
        CoreError::Validation {
            field: "ended_at",
            ..
        }
    ));

    let in_future =
        UtcTimestamp::from_datetime(clock.now_utc().as_datetime() + chrono::Duration::seconds(1));
    let err_future =
        sessions::trim_active_session(&mut conn, &clock, active.id, in_future, None).unwrap_err();
    assert!(matches!(
        err_future,
        CoreError::Validation {
            field: "ended_at",
            ..
        }
    ));

    // Close the session cleanly.
    sessions::stop_session(&mut conn, &clock, active.id, None).unwrap();

    // All active-session mutations on an already-closed session must return Conflict.
    assert!(matches!(
        sessions::stop_session(&mut conn, &clock, active.id, None).unwrap_err(),
        CoreError::Conflict(_)
    ));
    assert!(matches!(
        sessions::trim_active_session(&mut conn, &clock, active.id, clock.now_utc(), None)
            .unwrap_err(),
        CoreError::Conflict(_)
    ));
    assert!(matches!(
        sessions::discard_active_session(&mut conn, active.id).unwrap_err(),
        CoreError::Conflict(_)
    ));
}

#[test]
fn backward_clock_skew_clamps_to_zero_duration() {
    let clock = fixed_clock_utc(2026, 12, 10, 12, 0, 0);
    let mut conn = open_in_memory(&clock).unwrap();
    let item_id = create_basic_item(&mut conn, &clock, "Linear Algebra", ItemCategory::Topic);

    let active = sessions::start_session(&mut conn, &clock, item_id, None)
        .unwrap()
        .data;

    // Simulate NTP clock jumping backward 5 minutes.
    clock.set_utc(
        Utc.with_ymd_and_hms(2026, 12, 10, 11, 55, 0)
            .unwrap(),
    );

    let result = sessions::stop_session(&mut conn, &clock, active.id, None)
        .unwrap()
        .data;
    assert!(result.clock_skew_detected);
    assert_eq!(result.session.ended_at, Some(active.started_at));
    assert_eq!(result.session.duration_secs, 0);
}

#[test]
fn cross_midnight_daily_totals_clamps_finished_and_live_sessions() {
    // UTC+05:30 timezone: local midnight on 2026-12-11 is 2026-12-10T18:30:00.000Z.
    let offset = FixedOffset::east_opt(5 * 3600 + 30 * 60).unwrap();
    let start_utc = Utc.with_ymd_and_hms(2026, 12, 10, 18, 0, 0).unwrap();
    let clock = FixedClock::new(start_utc, offset);
    let mut conn = open_in_memory(&clock).unwrap();

    let item_id = create_basic_item(&mut conn, &clock, "Networking", ItemCategory::Skill);

    // Session 1: 2026-12-10T18:00:00Z .. 2026-12-10T19:00:00Z (30m before midnight, 30m after midnight).
    let s1 = sessions::start_session(&mut conn, &clock, item_id, None)
        .unwrap()
        .data;
    clock.set_utc(Utc.with_ymd_and_hms(2026, 12, 10, 19, 0, 0).unwrap());
    sessions::stop_session(&mut conn, &clock, s1.id, None).unwrap();

    // Session 2 (live): starts 2026-12-10T19:15:00Z, current clock 2026-12-10T19:25:00Z (10m live today).
    clock.set_utc(Utc.with_ymd_and_hms(2026, 12, 10, 19, 15, 0).unwrap());
    sessions::start_session(&mut conn, &clock, item_id, None).unwrap();
    clock.set_utc(Utc.with_ymd_and_hms(2026, 12, 10, 19, 25, 0).unwrap());

    assert_eq!(
        clock.local_today(),
        NaiveDate::from_ymd_opt(2026, 12, 11).unwrap()
    );
    let view = focus::get_focus_queue(&conn, &clock).unwrap();
    // 30 min (clamped from Session 1) + 10 min (live Session 2) = 40 min = 2400 secs.
    assert_eq!(view.today_logged_secs, 2400);
}

#[test]
fn focus_mutual_exclusion_and_sort_order_append() {
    let clock = fixed_clock_utc(2026, 12, 10, 12, 0, 0);
    let mut conn = open_in_memory(&clock).unwrap();

    let created = items::create_item(
        &mut conn,
        &clock,
        CreateItemInput {
            title: "Database Internals".into(),
            category: ItemCategory::Topic,
            priority: 3,
            deadline: None,
            notes: None,
            initial_subtopics: vec!["B-Trees".into(), "WAL".into()],
        },
    )
    .unwrap()
    .data;
    let subs = items::get_item_detail(&conn, &clock, created.id)
        .unwrap()
        .subtopics;

    // Stage two subtopics of the same item -> both coexist in Today.
    focus::stage_for_focus(&mut conn, &clock, created.id, Some(subs[0].id), FocusBucket::Today)
        .unwrap();
    let v2 = focus::stage_for_focus(
        &mut conn,
        &clock,
        created.id,
        Some(subs[1].id),
        FocusBucket::Today,
    )
    .unwrap()
    .data;
    assert_eq!(v2.today.len(), 2);

    // Stage whole item -> removes both subtopics for that item.
    let v3 = focus::stage_for_focus(&mut conn, &clock, created.id, None, FocusBucket::Now)
        .unwrap()
        .data;
    assert!(v3.today.is_empty());
    assert_eq!(v3.now.len(), 1);
    assert_eq!(v3.now[0].subtopic, None);
    let whole_focus_id = v3.now[0].focus_id;

    // Stage specific subtopic -> removes whole-item entry.
    let v4 = focus::stage_for_focus(
        &mut conn,
        &clock,
        created.id,
        Some(subs[0].id),
        FocusBucket::Today,
    )
    .unwrap()
    .data;
    assert!(v4.now.is_empty());
    assert_eq!(v4.today.len(), 1);
    assert_eq!(v4.today[0].subtopic.as_ref().unwrap().id, subs[0].id);
    let _ = whole_focus_id;
    let sub0_focus_id = v4.today[0].focus_id;

    // Stage second item in Now, then move sub0_focus_id to Now -> appends at MAX + 1.
    let item2 = create_basic_item(&mut conn, &clock, "Async Rust", ItemCategory::Skill);
    let v5 = focus::stage_for_focus(&mut conn, &clock, item2, None, FocusBucket::Now)
        .unwrap()
        .data;
    assert_eq!(v5.now.len(), 1);
    let item2_sort = v5.now[0].sort_order;

    let v6 = focus::set_focus_bucket(&mut conn, &clock, sub0_focus_id, FocusBucket::Now)
        .unwrap()
        .data;
    assert_eq!(v6.now.len(), 2);
    assert_eq!(v6.now[0].item.id, item2);
    assert_eq!(v6.now[1].focus_id, sub0_focus_id);
    assert!(v6.now[1].sort_order > item2_sort);
}

#[test]
fn focus_midnight_rollover_pure_read_and_write_prune() {
    let clock = fixed_clock_utc(2026, 12, 10, 23, 55, 0);
    let mut conn = open_in_memory(&clock).unwrap();

    let item_a = create_basic_item(&mut conn, &clock, "Yesterday Task", ItemCategory::Topic);
    let item_b = create_basic_item(&mut conn, &clock, "Today Task", ItemCategory::Topic);

    focus::stage_for_focus(&mut conn, &clock, item_a, None, FocusBucket::Now).unwrap();

    // Advance past midnight into 2026-12-11.
    clock.advance(chrono::Duration::minutes(10));
    assert_eq!(
        clock.local_today(),
        NaiveDate::from_ymd_opt(2026, 12, 11).unwrap()
    );

    // Pure read hides stale rows without mutating focus_queue in SQLite.
    let view_after_midnight = focus::get_focus_queue(&conn, &clock).unwrap();
    assert!(view_after_midnight.now.is_empty());
    let raw_count_before_write: i64 = conn
        .query_row("SELECT COUNT(*) FROM focus_queue", [], |r| r.get(0))
        .unwrap();
    assert_eq!(raw_count_before_write, 1);

    // Any focus write prunes stale rows and records new selected_date.
    let after_stage = focus::stage_for_focus(&mut conn, &clock, item_b, None, FocusBucket::Today)
        .unwrap()
        .data;
    assert_eq!(
        after_stage.selected_date,
        NaiveDate::from_ymd_opt(2026, 12, 11).unwrap()
    );
    assert_eq!(after_stage.today.len(), 1);
    assert_eq!(after_stage.today[0].item.id, item_b);

    let raw_count_after_write: i64 = conn
        .query_row("SELECT COUNT(*) FROM focus_queue", [], |r| r.get(0))
        .unwrap();
    assert_eq!(raw_count_after_write, 1);
}

#[test]
fn reorder_subtopics_and_focus_reject_duplicates_or_missing_ids() {
    let clock = fixed_clock_utc(2026, 12, 10, 12, 0, 0);
    let mut conn = open_in_memory(&clock).unwrap();

    let item1 = items::create_item(
        &mut conn,
        &clock,
        CreateItemInput {
            title: "Compilers".into(),
            category: ItemCategory::Project,
            priority: 2,
            deadline: None,
            notes: None,
            initial_subtopics: vec!["One".into(), "Two".into()],
        },
    )
    .unwrap()
    .data;
    let subs = items::get_item_detail(&conn, &clock, item1.id)
        .unwrap()
        .subtopics;
    let s0 = subs[0].id;
    let s1 = subs[1].id;

    // Duplicate IDs rejected.
    assert!(matches!(
        subtopics::reorder_subtopics(&mut conn, &clock, item1.id, vec![s0, s0]).unwrap_err(),
        CoreError::Validation {
            field: "ordered_ids",
            ..
        }
    ));
    // Missing ID rejected.
    assert!(matches!(
        subtopics::reorder_subtopics(&mut conn, &clock, item1.id, vec![s0]).unwrap_err(),
        CoreError::Validation {
            field: "ordered_ids",
            ..
        }
    ));
    // Foreign ID rejected.
    assert!(matches!(
        subtopics::reorder_subtopics(&mut conn, &clock, item1.id, vec![s0, 999_999]).unwrap_err(),
        CoreError::Validation {
            field: "ordered_ids",
            ..
        }
    ));
    // Valid reverse order succeeds.
    let reordered = subtopics::reorder_subtopics(&mut conn, &clock, item1.id, vec![s1, s0])
        .unwrap()
        .data;
    assert_eq!(reordered[0].id, s1);
    assert_eq!(reordered[1].id, s0);

    // Focus queue reorder validation.
    let item2 = create_basic_item(&mut conn, &clock, "Item 2", ItemCategory::Skill);
    focus::stage_for_focus(&mut conn, &clock, item1.id, None, FocusBucket::Today).unwrap();
    let f_view = focus::stage_for_focus(&mut conn, &clock, item2, None, FocusBucket::Today)
        .unwrap()
        .data;
    let f0 = f_view.today[0].focus_id;
    let f1 = f_view.today[1].focus_id;

    assert!(matches!(
        focus::reorder_focus_queue(&mut conn, &clock, FocusBucket::Today, vec![f0, f0])
            .unwrap_err(),
        CoreError::Validation {
            field: "ordered_ids",
            ..
        }
    ));
    assert!(matches!(
        focus::reorder_focus_queue(&mut conn, &clock, FocusBucket::Today, vec![f0]).unwrap_err(),
        CoreError::Validation {
            field: "ordered_ids",
            ..
        }
    ));

    let reordered_focus =
        focus::reorder_focus_queue(&mut conn, &clock, FocusBucket::Today, vec![f1, f0])
            .unwrap()
            .data;
    assert_eq!(reordered_focus.today[0].focus_id, f1);
    assert_eq!(reordered_focus.today[1].focus_id, f0);
}

#[test]
fn mutation_effects_flag_cross_domain_updates() {
    let clock = fixed_clock_utc(2026, 12, 10, 12, 0, 0);
    let mut conn = open_in_memory(&clock).unwrap();

    let created = items::create_item(
        &mut conn,
        &clock,
        CreateItemInput {
            title: "Active Project".into(),
            category: ItemCategory::Project,
            priority: 4,
            deadline: None,
            notes: None,
            initial_subtopics: vec!["Phase A".into()],
        },
    )
    .unwrap()
    .data;
    let sub_id = items::get_item_detail(&conn, &clock, created.id)
        .unwrap()
        .subtopics[0]
        .id;

    focus::stage_for_focus(&mut conn, &clock, created.id, Some(sub_id), FocusBucket::Now)
        .unwrap();
    sessions::start_session(&mut conn, &clock, created.id, Some(sub_id)).unwrap();

    clock.advance(chrono::Duration::seconds(5));
    let update_outcome = items::update_item(
        &mut conn,
        &clock,
        created.id,
        UpdateItemPatch {
            title: Some("Renamed Active Project".into()),
            category: None,
            priority: None,
            deadline: Patch::Unchanged,
            notes: Patch::Set(Some("updated notes".into())),
        },
    )
    .unwrap();
    assert_eq!(update_outcome.effects.backlog_item_id, Some(created.id));
    assert!(update_outcome.effects.focus_changed);
    assert!(update_outcome.effects.session_changed);

    clock.advance(chrono::Duration::seconds(5));
    let delete_sub_outcome = subtopics::delete_subtopic(&mut conn, &clock, sub_id).unwrap();
    assert_eq!(delete_sub_outcome.effects.backlog_item_id, Some(created.id));
    assert!(delete_sub_outcome.effects.focus_changed);
    assert!(delete_sub_outcome.effects.session_changed);

    let active_after = sessions::get_active_session(&conn).unwrap().unwrap();
    assert_eq!(active_after.item_title, "Renamed Active Project");
    assert_eq!(active_after.subtopic_id, None);
    assert_eq!(active_after.subtopic_title, None);
}

#[test]
fn archive_completed_tasks_sweeps_both_manual_and_subtopic_completed_items() {
    let clock = fixed_clock_utc(2026, 12, 10, 12, 0, 0);
    let mut conn = open_in_memory(&clock).unwrap();

    // 1. Manual item completed (staged in Now, with active timer running).
    let done_manual_id = create_basic_item(&mut conn, &clock, "Done Manual", ItemCategory::Topic);
    items::toggle_item_manual(&mut conn, &clock, done_manual_id, true).unwrap();
    focus::stage_for_focus(&mut conn, &clock, done_manual_id, None, FocusBucket::Now).unwrap();
    let active = sessions::start_session(&mut conn, &clock, done_manual_id, None)
        .unwrap()
        .data;

    // 2. Item with all subtopics completed (staged in Today).
    let done_subs = items::create_item(
        &mut conn,
        &clock,
        CreateItemInput {
            title: "Done Subs".into(),
            category: ItemCategory::Project,
            priority: 3,
            deadline: None,
            notes: None,
            initial_subtopics: vec!["S1".into(), "S2".into()],
        },
    )
    .unwrap()
    .data;
    let subs = items::get_item_detail(&conn, &clock, done_subs.id)
        .unwrap()
        .subtopics;
    subtopics::toggle_subtopic(&mut conn, &clock, subs[0].id, true).unwrap();
    subtopics::toggle_subtopic(&mut conn, &clock, subs[1].id, true).unwrap();
    focus::stage_for_focus(&mut conn, &clock, done_subs.id, None, FocusBucket::Today).unwrap();

    // 3. Open manual item (must stay active).
    let open_manual_id = create_basic_item(&mut conn, &clock, "Open Manual", ItemCategory::Skill);
    focus::stage_for_focus(&mut conn, &clock, open_manual_id, None, FocusBucket::Today).unwrap();

    // 4. Partially completed item (must stay active).
    let partial_subs = items::create_item(
        &mut conn,
        &clock,
        CreateItemInput {
            title: "Partial Subs".into(),
            category: ItemCategory::Topic,
            priority: 2,
            deadline: None,
            notes: None,
            initial_subtopics: vec!["P1".into(), "P2".into()],
        },
    )
    .unwrap()
    .data;
    let p_subs = items::get_item_detail(&conn, &clock, partial_subs.id)
        .unwrap()
        .subtopics;
    subtopics::toggle_subtopic(&mut conn, &clock, p_subs[0].id, true).unwrap();

    clock.advance(chrono::Duration::minutes(10));
    let outcome = items::archive_completed_tasks(&mut conn, &clock).unwrap();

    assert_eq!(outcome.data.archived_count, 2);
    assert_eq!(
        outcome.data.archived_item_ids,
        vec![done_manual_id, done_subs.id]
    );
    assert_eq!(outcome.data.stopped_session_id, Some(active.id));
    assert!(outcome.effects.backlog_changed);
    assert!(outcome.effects.focus_changed);
    assert!(outcome.effects.session_changed);

    // Active timer was stopped cleanly.
    assert!(sessions::get_active_session(&conn).unwrap().is_none());

    // Only the open and partial items remain active.
    let active_list = items::list_items(
        &conn,
        &clock,
        &ItemFilter {
            category: None,
            archived: false,
            completed: None,
        },
        ItemSort::PriorityDeadline,
    )
    .unwrap();
    let active_ids: Vec<i64> = active_list.iter().map(|i| i.id).collect();
    assert_eq!(active_ids.len(), 2);
    assert!(active_ids.contains(&open_manual_id));
    assert!(active_ids.contains(&partial_subs.id));

    // Archived list contains both swept items.
    let archived_list = items::list_items(
        &conn,
        &clock,
        &ItemFilter {
            category: None,
            archived: true,
            completed: None,
        },
        ItemSort::PriorityDeadline,
    )
    .unwrap();
    let archived_ids: Vec<i64> = archived_list.iter().map(|i| i.id).collect();
    assert!(archived_ids.contains(&done_manual_id));
    assert!(archived_ids.contains(&done_subs.id));

    // Focus queue keeps only open_manual_id.
    let queue = focus::get_focus_queue(&conn, &clock).unwrap();
    assert!(queue.now.is_empty());
    assert_eq!(queue.today.len(), 1);
    assert_eq!(queue.today[0].item.id, open_manual_id);

    // Second sweep is a clean no-op.
    let second = items::archive_completed_tasks(&mut conn, &clock).unwrap();
    assert_eq!(second.data.archived_count, 0);
    assert!(!second.effects.backlog_changed);
    assert!(!second.effects.focus_changed);
    assert!(!second.effects.session_changed);
}

#[test]
fn real_time_auto_archive_on_manual_and_last_subtopic_completion() {
    let clock = fixed_clock_utc(2026, 12, 10, 12, 0, 0);
    let mut conn = open_in_memory(&clock).unwrap();

    // Manual item with active timer and focus staging completes with auto_archive = true.
    let manual_id = create_basic_item(&mut conn, &clock, "Manual Auto", ItemCategory::Skill);
    focus::stage_for_focus(&mut conn, &clock, manual_id, None, FocusBucket::Now).unwrap();
    sessions::start_session(&mut conn, &clock, manual_id, None).unwrap();

    clock.advance(chrono::Duration::minutes(5));
    let manual_res =
        items::toggle_item_manual_with_auto_archive(&mut conn, &clock, manual_id, true, true)
            .unwrap();
    assert!(manual_res.data.effective_completed);
    assert!(manual_res.data.is_archived);
    assert!(manual_res.effects.focus_changed);
    assert!(manual_res.effects.session_changed);
    assert!(sessions::get_active_session(&conn).unwrap().is_none());
    assert!(focus::get_focus_queue(&conn, &clock).unwrap().now.is_empty());

    // Multi-subtopic item: completing first subtopic leaves item active; last subtopic archives it.
    let parent = items::create_item(
        &mut conn,
        &clock,
        CreateItemInput {
            title: "Subtopic Auto".into(),
            category: ItemCategory::Project,
            priority: 3,
            deadline: None,
            notes: None,
            initial_subtopics: vec!["First".into(), "Second".into()],
        },
    )
    .unwrap()
    .data;
    let subs = items::get_item_detail(&conn, &clock, parent.id)
        .unwrap()
        .subtopics;
    focus::stage_for_focus(&mut conn, &clock, parent.id, Some(subs[1].id), FocusBucket::Today)
        .unwrap();
    sessions::start_session(&mut conn, &clock, parent.id, Some(subs[1].id)).unwrap();

    clock.advance(chrono::Duration::minutes(2));
    let first_res =
        subtopics::toggle_subtopic_with_auto_archive(&mut conn, &clock, subs[0].id, true, true)
            .unwrap();
    assert!(!first_res.data.effective_completed);
    assert!(!first_res.data.is_archived);
    assert!(sessions::get_active_session(&conn).unwrap().is_some());

    clock.advance(chrono::Duration::minutes(3));
    let second_res =
        subtopics::toggle_subtopic_with_auto_archive(&mut conn, &clock, subs[1].id, true, true)
            .unwrap();
    assert!(second_res.data.effective_completed);
    assert!(second_res.data.is_archived);
    assert!(second_res.effects.focus_changed);
    assert!(second_res.effects.session_changed);
    assert!(sessions::get_active_session(&conn).unwrap().is_none());
    assert!(focus::get_focus_queue(&conn, &clock).unwrap().today.is_empty());

    // Subtopic completion timestamps remain intact for weekly analytics after archiving.
    let detail_after = items::get_item_detail(&conn, &clock, parent.id).unwrap();
    assert!(detail_after.item.is_archived);
    assert!(detail_after
        .subtopics
        .iter()
        .all(|s| s.is_completed && s.completed_at.is_some()));

    // Manual restore leaves item unarchived without erasing subtopic timestamps.
    let restored = items::archive_item(&mut conn, &clock, parent.id, false).unwrap();
    assert!(!restored.data.is_archived);
    assert!(restored.data.effective_completed);
}
