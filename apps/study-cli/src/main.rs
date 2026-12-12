use std::path::PathBuf;
use std::process::ExitCode;

use chrono::NaiveDate;
use clap::{ArgAction, Args, Parser, Subcommand, ValueEnum};
use study_core::clock::SystemClock;
use study_core::db::backup::{backup_sqlite, export_json};
use study_core::db::open_and_migrate;
use study_core::db::paths::resolve_paths;
use study_core::domain::{FocusBucket, ItemCategory};
use study_core::dto::{CreateItemInput, ItemFilter, ItemSort};
use study_core::error::CoreError;
use study_core::service::{focus, items, sessions, subtopics};

#[derive(Debug, Parser)]
#[command(name = "study-cli", about = "Headless CLI for Study Tracker")]
struct Cli {
    /// Emit machine-readable JSON output.
    #[arg(long, global = true)]
    json: bool,

    #[command(subcommand)]
    command: Command,
}

#[derive(Debug, Clone, Copy, ValueEnum)]
enum CliCategory {
    Project,
    Skill,
    Topic,
}

impl From<CliCategory> for ItemCategory {
    fn from(value: CliCategory) -> Self {
        match value {
            CliCategory::Project => Self::Project,
            CliCategory::Skill => Self::Skill,
            CliCategory::Topic => Self::Topic,
        }
    }
}

#[derive(Debug, Clone, Copy, ValueEnum)]
enum CliBucket {
    Now,
    Today,
}

impl From<CliBucket> for FocusBucket {
    fn from(value: CliBucket) -> Self {
        match value {
            CliBucket::Now => Self::Now,
            CliBucket::Today => Self::Today,
        }
    }
}

#[derive(Debug, Clone, Copy, ValueEnum)]
enum BackupFormat {
    Sqlite,
    Json,
}

#[derive(Debug, Subcommand)]
enum Command {
    /// Initialize or migrate the SQLite database and print its resolved path.
    Init,
    /// List backlog items.
    List {
        #[arg(long, value_enum)]
        category: Option<CliCategory>,
        #[arg(long)]
        archived: bool,
    },
    /// Create a new backlog study item.
    Add {
        #[arg(long)]
        title: String,
        #[arg(long, value_enum)]
        category: CliCategory,
        #[arg(long, default_value_t = 2)]
        priority: u8,
        #[arg(long, value_parser = parse_deadline)]
        deadline: Option<NaiveDate>,
        #[arg(long)]
        notes: Option<String>,
        #[arg(long = "subtopic")]
        subtopics: Vec<String>,
    },
    /// Manage subtopics under a study item.
    Subtopic(SubtopicArgs),
    /// Manage the ephemeral Today / Right Now focus queue.
    Focus(FocusArgs),
    /// Manage the active study session timer.
    Timer(TimerArgs),
    /// Create a SQLite or JSON backup at the target path.
    Backup {
        #[arg(long, value_enum)]
        format: BackupFormat,
        #[arg(long)]
        out: PathBuf,
    },
    /// Seed 3 sample study items with subtopics if the backlog is empty.
    Seed,
}

#[derive(Debug, Args)]
struct SubtopicArgs {
    #[command(subcommand)]
    command: SubtopicCommand,
}

#[derive(Debug, Subcommand)]
enum SubtopicCommand {
    /// Add a subtopic to an existing item.
    Add {
        #[arg(long)]
        item: i64,
        #[arg(long)]
        title: String,
    },
    /// Toggle completion on a subtopic.
    Toggle {
        #[arg(long)]
        id: i64,
        #[arg(long, action = ArgAction::Set)]
        completed: bool,
    },
}

#[derive(Debug, Args)]
struct FocusArgs {
    #[command(subcommand)]
    command: FocusCommand,
}

#[derive(Debug, Subcommand)]
enum FocusCommand {
    /// Stage an item or subtopic into the focus queue.
    Stage {
        #[arg(long)]
        item: i64,
        #[arg(long)]
        subtopic: Option<i64>,
        #[arg(long, value_enum, default_value_t = CliBucket::Today)]
        bucket: CliBucket,
    },
    /// Show today's focus queue.
    List,
    /// Clear the focus queue without stopping any active timer.
    Clear,
}

#[derive(Debug, Args)]
struct TimerArgs {
    #[command(subcommand)]
    command: TimerCommand,
}

#[derive(Debug, Subcommand)]
enum TimerCommand {
    /// Start a study timer for an item or subtopic.
    Start {
        #[arg(long)]
        item: i64,
        #[arg(long)]
        subtopic: Option<i64>,
    },
    /// Stop an active study timer.
    Stop {
        #[arg(long)]
        id: i64,
        #[arg(long)]
        notes: Option<String>,
    },
    /// Show the currently active study timer.
    Status,
}

fn parse_deadline(raw: &str) -> Result<NaiveDate, String> {
    NaiveDate::parse_from_str(raw, "%Y-%m-%d")
        .map_err(|err| format!("invalid date '{raw}'; expected YYYY-MM-DD ({err})"))
}

macro_rules! print_json {
    ($val:expr) => {{
        let rendered = serde_json::to_string_pretty(&$val).map_err(std::io::Error::other)?;
        println!("{rendered}");
    }};
}

fn run() -> Result<(), CoreError> {
    let cli = Cli::parse();
    let json = cli.json;
    let clock = SystemClock;
    let paths = resolve_paths()?;
    let mut conn = open_and_migrate(&paths, &clock)?;

    match cli.command {
        Command::Init => {
            if json {
                print_json!(serde_json::json!({
                    "db_path": paths.db_path.display().to_string(),
                    "data_dir": paths.data_dir.display().to_string(),
                }));
            } else {
                println!("Database ready: {}", paths.db_path.display());
            }
        }
        Command::List { category, archived } => {
            let filter = ItemFilter {
                category: category.map(ItemCategory::from),
                archived,
                completed: None,
            };
            let listed = items::list_items(&conn, &clock, &filter, ItemSort::PriorityDeadline)?;
            if json {
                print_json!(listed);
            } else if listed.is_empty() {
                println!("No study items found.");
            } else {
                for item in listed {
                    let status = if item.effective_completed { "done" } else { "open" };
                    println!(
                        "#{} [{}|p{}|{}] {} ({}/{})",
                        item.id,
                        item.category.as_str(),
                        item.priority,
                        status,
                        item.title,
                        item.completed_subtopics,
                        item.total_subtopics
                    );
                }
            }
        }
        Command::Add {
            title,
            category,
            priority,
            deadline,
            notes,
            subtopics: initial_subtopics,
        } => {
            let outcome = items::create_item(
                &mut conn,
                &clock,
                CreateItemInput {
                    title,
                    category: category.into(),
                    priority,
                    deadline,
                    notes,
                    initial_subtopics,
                },
            )?;
            if json {
                print_json!(outcome.data);
            } else {
                println!(
                    "Created item #{} ({}) {}",
                    outcome.data.id,
                    outcome.data.category.as_str(),
                    outcome.data.title
                );
            }
        }
        Command::Subtopic(args) => match args.command {
            SubtopicCommand::Add { item, title } => {
                let outcome = subtopics::add_subtopic(&mut conn, &clock, item, title)?;
                if json {
                    print_json!(outcome.data);
                } else {
                    println!(
                        "Added subtopic to item #{} ({}/{})",
                        outcome.data.id,
                        outcome.data.completed_subtopics,
                        outcome.data.total_subtopics
                    );
                }
            }
            SubtopicCommand::Toggle { id, completed } => {
                let outcome = subtopics::toggle_subtopic(&mut conn, &clock, id, completed)?;
                if json {
                    print_json!(outcome.data);
                } else {
                    println!(
                        "Updated subtopic #{id}; item #{} ({}/{})",
                        outcome.data.id,
                        outcome.data.completed_subtopics,
                        outcome.data.total_subtopics
                    );
                }
            }
        },
        Command::Focus(args) => match args.command {
            FocusCommand::Stage {
                item,
                subtopic,
                bucket,
            } => {
                let outcome =
                    focus::stage_for_focus(&mut conn, &clock, item, subtopic, bucket.into())?;
                if json {
                    print_json!(outcome.data);
                } else {
                    println!(
                        "Focus queue ({}): {} now, {} today",
                        outcome.data.selected_date,
                        outcome.data.now.len(),
                        outcome.data.today.len()
                    );
                }
            }
            FocusCommand::List => {
                let view = focus::get_focus_queue(&conn, &clock)?;
                if json {
                    print_json!(view);
                } else {
                    println!(
                        "Focus {} (logged {}s):",
                        view.selected_date, view.today_logged_secs
                    );
                    for entry in &view.now {
                        println!("  [now]   #{} {}", entry.focus_id, entry.item.title);
                    }
                    for entry in &view.today {
                        println!("  [today] #{} {}", entry.focus_id, entry.item.title);
                    }
                }
            }
            FocusCommand::Clear => {
                focus::clear_focus_queue(&mut conn)?;
                if json {
                    print_json!(serde_json::json!({ "cleared": true }));
                } else {
                    println!("Cleared focus queue.");
                }
            }
        },
        Command::Timer(args) => match args.command {
            TimerCommand::Start { item, subtopic } => {
                let outcome = sessions::start_session(&mut conn, &clock, item, subtopic)?;
                if json {
                    print_json!(outcome.data);
                } else {
                    println!(
                        "Started timer #{} for item #{}: {}",
                        outcome.data.id, outcome.data.item_id, outcome.data.item_title
                    );
                }
            }
            TimerCommand::Stop { id, notes } => {
                let outcome = sessions::stop_session(&mut conn, &clock, id, notes)?;
                if json {
                    print_json!(outcome.data);
                } else {
                    println!(
                        "Stopped timer #{} ({}s, skew={})",
                        outcome.data.session.id,
                        outcome.data.session.duration_secs,
                        outcome.data.clock_skew_detected
                    );
                }
            }
            TimerCommand::Status => {
                let active = sessions::get_active_session(&conn)?;
                if json {
                    print_json!(active);
                } else if let Some(s) = active {
                    println!(
                        "Active timer #{}: {} [{}] since {}",
                        s.id,
                        s.item_title,
                        s.item_category.as_str(),
                        s.started_at
                    );
                } else {
                    println!("No active timer.");
                }
            }
        },
        Command::Backup { format, out } => {
            let report = match format {
                BackupFormat::Sqlite => {
                    drop(conn);
                    backup_sqlite(&paths.db_path, &out, &clock)?
                }
                BackupFormat::Json => export_json(&conn, &out, &clock)?,
            };
            if json {
                print_json!(report);
            } else {
                println!(
                    "Backup written to {} ({} bytes)",
                    report.destination, report.bytes_written
                );
            }
        }
        Command::Seed => {
            let active_items = items::list_items(
                &conn,
                &clock,
                &ItemFilter {
                    category: None,
                    archived: false,
                    completed: None,
                },
                ItemSort::PriorityDeadline,
            )?;
            let archived_items = items::list_items(
                &conn,
                &clock,
                &ItemFilter {
                    category: None,
                    archived: true,
                    completed: None,
                },
                ItemSort::PriorityDeadline,
            )?;

            if !active_items.is_empty() || !archived_items.is_empty() {
                if json {
                    print_json!(serde_json::json!({
                        "seeded": false,
                        "items": [],
                    }));
                } else {
                    println!("Database already contains items; skipping seed.");
                }
                return Ok(());
            }

            let samples = [
                CreateItemInput {
                    title: "Build Local-First Study Tracker".to_string(),
                    category: ItemCategory::Project,
                    priority: 4,
                    deadline: None,
                    notes: Some("Pure Rust core + SQLite + Tauri v2".to_string()),
                    initial_subtopics: vec![
                        "Schema & Migrations".to_string(),
                        "Service Invariants".to_string(),
                        "Desktop IPC".to_string(),
                    ],
                },
                CreateItemInput {
                    title: "Rust Async & Concurrency Mastery".to_string(),
                    category: ItemCategory::Skill,
                    priority: 3,
                    deadline: None,
                    notes: Some("Channels, mutex discipline, cancellation".to_string()),
                    initial_subtopics: vec![
                        "Tokio select! & Notify".to_string(),
                        "Blocking Pool Isolation".to_string(),
                    ],
                },
                CreateItemInput {
                    title: "SQLite Query Planner & Indexing".to_string(),
                    category: ItemCategory::Topic,
                    priority: 2,
                    deadline: None,
                    notes: Some("Covering indexes and EXPLAIN QUERY PLAN".to_string()),
                    initial_subtopics: vec![
                        "Correlated Subquery Views".to_string(),
                        "Partial Unique Indexes".to_string(),
                    ],
                },
            ];

            let mut created = Vec::with_capacity(samples.len());
            for sample in samples {
                created.push(items::create_item(&mut conn, &clock, sample)?.data);
            }

            if json {
                print_json!(serde_json::json!({
                    "seeded": true,
                    "items": created,
                }));
            } else {
                println!("Seeded {} sample study items.", created.len());
            }
        }
    }

    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("error: {err}");
            ExitCode::FAILURE
        }
    }
}
