# Engineering Rules

1. Source of Truth: `docs/ARCHITECTURE.md` is authoritative. Never invent tables, columns, IPC commands, or relax invariants.
2. Strict Dependency DAG:
   - `study-desktop` and `study-cli` depend on `study-core`.
   - Inside `study-core`: `service` -> `repo` -> `db` -> `domain` / `error`.
   - `study-core/src/domain` MUST NOT import `rusqlite` or `tauri`.
   - `study-core` MUST NOT depend on `tauri` or any macOS/AppKit crate.
3. No Panics in Production Code: Never use `.unwrap()` or `.expect()` outside `#[cfg(test)]`. Propagate `CoreError` / `ApiError`.
4. No Direct System Time: Never call `Utc::now()`, `Local::now()`, or `SystemTime::now()` inside `study-core/src/service` or `study-core/src/repo`. Always inject `&dyn Clock`.
5. No Raw SQL Path Interpolation: Always pass paths to `VACUUM INTO ?1` as bound parameters using absolute paths.
6. Mandatory Verification Gate: Before finishing any task, run:
   - `cargo test --workspace`
   - `cargo clippy --workspace --all-targets -- -D warnings`
   Fix every warning and test failure before reporting completion.
