use std::path::Path;
use std::process::Command;

use rusqlite::Connection;
use serde_json::Value;
use study_core::clock::SystemClock;
use study_core::db::paths::AppPaths;
use study_core::db::{open_and_migrate, read_data_version};
use study_core::service::sessions;

fn cli_bin() -> &'static str {
    env!("CARGO_BIN_EXE_study-cli")
}

fn temp_paths(base: &Path) -> AppPaths {
    let data_dir = base.to_path_buf();
    AppPaths {
        db_path: data_dir.join("study.db"),
        backups_dir: data_dir.join("backups"),
        lock_file: data_dir.join("desktop.lock"),
        logs_dir: data_dir.join("logs"),
        data_dir,
    }
}

fn run_cli(data_dir: &Path, args: &[&str]) -> String {
    let output = Command::new(cli_bin())
        .env("STUDY_TRACKER_DATA_DIR", data_dir)
        .env_remove("STUDY_TRACKER_DB_PATH")
        .args(args)
        .output()
        .unwrap();

    assert!(
        output.status.success(),
        "study-cli {:?} failed ({}):\nstdout: {}\nstderr: {}",
        args,
        output.status,
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );

    String::from_utf8(output.stdout).unwrap()
}

#[test]
fn cli_external_write_advances_data_version() {
    let temp_dir = tempfile::tempdir().unwrap();
    let paths = temp_paths(temp_dir.path());
    let conn_a = open_and_migrate(&paths, &SystemClock).unwrap();
    let version_before = read_data_version(&conn_a).unwrap();

    let add_stdout = run_cli(
        temp_dir.path(),
        &[
            "--json",
            "add",
            "--title",
            "CLI External Task",
            "--category",
            "project",
            "--priority",
            "3",
        ],
    );
    let added_json: Value = serde_json::from_str(&add_stdout).unwrap();
    let item_id = added_json["id"].as_i64().unwrap();

    let item_id_str = item_id.to_string();
    let start_stdout = run_cli(
        temp_dir.path(),
        &["--json", "timer", "start", "--item", &item_id_str],
    );
    let started_json: Value = serde_json::from_str(&start_stdout).unwrap();
    let session_id = started_json["id"].as_i64().unwrap();

    let version_after = read_data_version(&conn_a).unwrap();
    assert_ne!(
        version_after, version_before,
        "PRAGMA data_version on connection A should advance after external study-cli writes"
    );

    let active = sessions::get_active_session(&conn_a)
        .unwrap()
        .expect("active session started by CLI should be visible on connection A");
    assert_eq!(active.id, session_id);
    assert_eq!(active.item_id, item_id);
    assert_eq!(active.item_title, "CLI External Task");
}

#[test]
fn cli_backup_sqlite_and_json() {
    let temp_dir = tempfile::tempdir().unwrap();
    let data_dir = temp_dir.path().join("data");
    std::fs::create_dir_all(&data_dir).unwrap();

    let seed_stdout = run_cli(&data_dir, &["--json", "seed"]);
    let seed_json: Value = serde_json::from_str(&seed_stdout).unwrap();
    assert_eq!(seed_json["seeded"], Value::Bool(true));
    assert_eq!(seed_json["items"].as_array().unwrap().len(), 3);

    let sqlite_out = temp_dir.path().join("exports").join("cli-backup.db");
    let json_out = temp_dir.path().join("exports").join("cli-backup.json");

    let sqlite_out_str = sqlite_out.to_str().unwrap();
    let json_out_str = json_out.to_str().unwrap();

    run_cli(
        &data_dir,
        &[
            "--json",
            "backup",
            "--format",
            "sqlite",
            "--out",
            sqlite_out_str,
        ],
    );
    run_cli(
        &data_dir,
        &["--json", "backup", "--format", "json", "--out", json_out_str],
    );

    assert!(sqlite_out.exists(), "SQLite backup file should exist");
    assert!(json_out.exists(), "JSON backup file should exist");

    let backup_conn = Connection::open(&sqlite_out).unwrap();
    let item_count: i64 = backup_conn
        .query_row("SELECT COUNT(*) FROM study_items", [], |r| r.get(0))
        .unwrap();
    let subtopic_count: i64 = backup_conn
        .query_row("SELECT COUNT(*) FROM subtopics", [], |r| r.get(0))
        .unwrap();
    assert_eq!(item_count, 3);
    assert!(subtopic_count > 0);

    let raw_json = std::fs::read_to_string(&json_out).unwrap();
    let exported: Value = serde_json::from_str(&raw_json).unwrap();
    assert_eq!(exported["schema_version"].as_u64().unwrap(), 2);
    assert_eq!(exported["study_items"].as_array().unwrap().len(), 3);
    assert!(!exported["subtopics"].as_array().unwrap().is_empty());
}
