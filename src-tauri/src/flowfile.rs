//! Flow file I/O (desktop).
//!
//! A flow is a `.ebb` file the user owns, opens, and backs up with the rest of
//! their filesystem. This module is the byte layer for those files: it resolves
//! the default flows directory, reads and writes flow text, and keeps the
//! recent-flows list beside the config file. It knows nothing about the format
//! - the frontend parses and validates.
//!
//! The filesystem plugin is deliberately not used. Its scope model cannot
//! express "whatever path the user picked, remembered across restarts" without
//! persisting an ever-growing path allowlist to disk, which is a poor trade
//! against granting the webview a general filesystem API. These six commands
//! are the whole surface instead, and the recents path is fixed here rather than
//! passed in, so it cannot be steered from JS.
//!
//! Path arguments are not uniform across this surface, and none of them is
//! trusted for being picker-derived. `read_flow_file` and `write_flow_file`
//! take whole paths on purpose, and those paths reach them from argv, from the
//! `?path=` query param and from `recents.json` as much as from a native
//! picker. `create_flow_file` takes a directory plus a name, and the name is
//! the one fragment a remote peer can steer, so it is reduced to a bare
//! filename before it is joined.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use serde::Serialize;

const EXT: &str = "ebb";

/// Where the start screen files new flows, and the home dir it shortens for
/// display. Resolution only; nothing is created until a flow is written.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FlowPaths {
    flows_dir: String,
    home: String,
}

fn home_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        std::env::var_os("USERPROFILE").map(PathBuf::from)
    }
    #[cfg(not(windows))]
    {
        std::env::var_os("HOME").map(PathBuf::from)
    }
}

#[tauri::command]
pub fn flow_paths() -> Result<FlowPaths, String> {
    let home = home_dir().ok_or("Could not locate your home directory")?;
    Ok(FlowPaths {
        flows_dir: home
            .join("Documents")
            .join("ebb")
            .to_string_lossy()
            .into_owned(),
        home: home.to_string_lossy().into_owned(),
    })
}

// --- Flow files ----------------------------------------------------------------

/// File commands run off the main thread, so two writes can arrive at once,
/// and two writes to one target share one temp path: each would unlink the
/// other's half-written temp file and rename it into place.
// ponytail: one lock for every target; per-path locks if exports ever queue behind autosaves noticeably
static WRITE_LOCK: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

/// The hidden name a write goes through on its way to `name`. Filesystems stop
/// a filename at 255 bytes, so a name near that is cut to leave room for the
/// dot and the extension: otherwise a flow could be created under a name it
/// could then never be saved to. Two long names can share the result, which
/// `WRITE_LOCK` makes safe.
fn temp_name(name: &str) -> String {
    const MAX_NAME: usize = 255;
    let mut end = name.len().min(MAX_NAME - "..tmp".len());
    while !name.is_char_boundary(end) {
        end -= 1;
    }
    format!(".{}.tmp", &name[..end])
}

/// Write via a temp file in the same directory, then rename over the target.
/// The rename is the atomic step, but only if the bytes are already durable, so
/// the temp file is synced before it is moved: a crash mid-round can cost the
/// last debounce interval, never a truncated flow.
pub(crate) fn write_atomic(path: &Path, contents: &[u8]) -> Result<(), String> {
    let _held = WRITE_LOCK.lock();
    let dir = path
        .parent()
        .ok_or_else(|| format!("{} has no parent directory", path.display()))?;
    fs::create_dir_all(dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;

    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| format!("{} has no filename", path.display()))?;
    let tmp = dir.join(temp_name(name));

    let write = || -> std::io::Result<()> {
        // A leftover temp path may be a symlink someone planted. The unlink
        // drops the link itself rather than the file it points at, and
        // `create_new` refuses to open through one that appears in between.
        // The final rename never follows a link, so this is the only step that
        // needs the guard.
        let _ = fs::remove_file(&tmp);
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)?;
        f.write_all(contents)?;
        f.sync_all()
    };
    if let Err(e) = retry_while(windows_lock, write) {
        let _ = fs::remove_file(&tmp);
        return Err(format!("Could not save {}: {e}", path.display()));
    }

    retry_while(windows_lock, || fs::rename(&tmp, path)).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("Could not save {}: {e}", path.display())
    })
}

/// Windows Defender and the search indexer open a file the moment it is
/// written, and while they hold it a rename over it, or a delete-pending temp
/// path, fails with access denied or a sharing violation. The hold lasts
/// milliseconds, so the same step is retried rather than reported: reported,
/// it fails every autosave in a burst and, on the way out, keeps the window
/// from closing at all. Elsewhere a permission error is real and is not retried.
pub(crate) fn windows_lock(e: &std::io::Error) -> bool {
    // ERROR_ACCESS_DENIED, ERROR_SHARING_VIOLATION, ERROR_LOCK_VIOLATION
    cfg!(windows) && matches!(e.raw_os_error(), Some(5 | 32 | 33))
}

/// Runs `op`, retrying with doubling backoff while `transient` says the error
/// will clear. The waits total about 1.3s, inside the shell's flush deadline.
pub(crate) fn retry_while<T>(
    transient: fn(&std::io::Error) -> bool,
    mut op: impl FnMut() -> std::io::Result<T>,
) -> std::io::Result<T> {
    let mut wait = std::time::Duration::from_millis(10);
    for _ in 0..7 {
        match op() {
            Err(e) if transient(&e) => std::thread::sleep(wait),
            done => return done,
        }
        wait *= 2;
    }
    op()
}

/// Modification time in epoch milliseconds. The frontend carries this back on
/// the next write so we can tell whether anything else touched the file.
fn mtime_ms(path: &Path) -> Result<f64, String> {
    let meta = fs::metadata(path).map_err(|e| format!("Could not stat {}: {e}", path.display()))?;
    let modified = meta.modified().map_err(|e| {
        format!(
            "Could not read the modified time of {}: {e}",
            path.display()
        )
    })?;
    Ok(modified
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| {
            format!(
                "{} has a modified time before the epoch: {e}",
                path.display()
            )
        })?
        .as_secs_f64()
        * 1000.0)
}

/// A flow's contents plus the stamp that identifies this version of the file.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FlowSnapshot {
    text: String,
    mtime_ms: f64,
}

/// Marks a refusal to overwrite a file that changed underneath us. The
/// frontend matches on this prefix, so it must not drift.
pub const CONFLICT: &str = "conflict:";

/// `None` means the file is gone, which is an ordinary outcome: a recent entry
/// whose flow was moved or deleted is dropped from the list rather than raised
/// as an error.
#[tauri::command(async)]
pub fn read_flow_file(path: String) -> Result<Option<FlowSnapshot>, String> {
    /// A flow is pretty-printed JSON of one round; a fat real one is a few MB.
    /// The whole file becomes a String, an IPC copy and a parsed object tree, so
    /// the size has to be refused before the bytes are read. Matches
    /// `MAX_FLOW_TEXT_CHARS` on the parse side.
    const MAX_FLOW_BYTES: u64 = 64 * 1024 * 1024;
    // A missing file falls through to the read below, which reports it as None.
    if fs::metadata(&path).map(|m| m.len()).unwrap_or(0) > MAX_FLOW_BYTES {
        return Err(format!("{path} is too large to be a flow"));
    }

    let text = match fs::read_to_string(&path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("Could not read {path}: {e}")),
    };
    Ok(Some(FlowSnapshot {
        text,
        mtime_ms: mtime_ms(Path::new(&path))?,
    }))
}

/// Write a flow, refusing if the file changed since `expected_mtime_ms`.
///
/// The check lives here rather than in a separate stat call so it cannot race
/// the write. `None` forces the write, which is what "keep mine" does after the
/// user has been told about a conflict. Resolves to the new stamp.
#[tauri::command(async)]
pub fn write_flow_file(
    path: String,
    contents: String,
    expected_mtime_ms: Option<f64>,
) -> Result<f64, String> {
    let target = Path::new(&path);

    if let Some(expected) = expected_mtime_ms {
        if let Ok(current) = mtime_ms(target) {
            // Filesystem timestamps are coarse (1s on some filesystems), so
            // compare with a tolerance rather than for equality.
            if (current - expected).abs() > 1.0 {
                return Err(format!(
                    "{CONFLICT}{} changed outside ebb since you opened it",
                    target.display()
                ));
            }
        }
        // A missing file is not a conflict: it was deleted or moved, and
        // writing it back is the friendlier outcome.
    }

    write_atomic(target, contents.as_bytes())?;
    mtime_ms(target)
}

/// Create a flow without ever overwriting one, returning the path actually
/// used. Deduping here rather than in JS keeps the check and the create in one
/// step, so two flows made in the same second cannot race onto one filename.
///
/// `name` is reduced to its last component before it is joined, because it is
/// the one path fragment this shell accepts that a remote peer can steer: a
/// joined round's suggested filename is derived from the host's document. An
/// absolute `name` would otherwise replace `dir` outright, and a `..` one would
/// climb out of it, so `dir` is a boundary only once the reduction has run.
#[tauri::command(async)]
pub fn create_flow_file(dir: String, name: String, contents: String) -> Result<String, String> {
    let dir = PathBuf::from(dir);
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;

    let name = Path::new(&name)
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or("Not a flow name")?;
    let stem = portable_stem(name.strip_suffix(&format!(".{EXT}")).unwrap_or(name));
    if stem.is_empty() {
        return Err("Not a flow name".into());
    }

    for n in 1..1000 {
        let candidate = if n == 1 {
            format!("{stem}.{EXT}")
        } else {
            format!("{stem}-{n}.{EXT}")
        };
        let path = dir.join(&candidate);
        match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
        {
            Ok(mut f) => {
                f.write_all(contents.as_bytes())
                    .and_then(|()| f.sync_all())
                    .map_err(|e| format!("Could not write {}: {e}", path.display()))?;
                return Ok(path.to_string_lossy().into_owned());
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("Could not create {}: {e}", path.display())),
        }
    }
    Err(format!("Too many flows already named {stem}"))
}

/// A typed flow name made safe to be a file on every desktop, since a flow
/// moves between machines. NTFS reads a colon as a stream separator, so
/// "Round 1: Aff" would become an empty file named "Round 1" with the flow
/// hidden in a stream that copying and email both drop. The other characters
/// Windows refuses fail the create outright, a trailing dot or space is
/// silently stripped by Windows (so the file would not be where ebb thinks),
/// and a device name such as NUL writes to the device rather than a file.
fn portable_stem(stem: &str) -> String {
    let mut out: String = stem
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '-',
            c if c.is_control() => '-',
            c => c,
        })
        .collect();
    out.truncate(out.trim_end_matches(['.', ' ']).len());
    // Windows reads the device off everything before the first dot, spaces at
    // its end aside, so that is the part the underscore has to change.
    let base = out.split('.').next().unwrap_or("").trim_end().len();
    let device = out[..base].to_ascii_uppercase();
    let reserved = matches!(device.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ((device.starts_with("COM") || device.starts_with("LPT"))
            && device.len() == 4
            && device.as_bytes()[3].is_ascii_digit());
    if reserved {
        out.insert(base, '_');
    }
    out
}

// --- Recent flows ----------------------------------------------------------------

fn recents_path() -> Option<PathBuf> {
    crate::config::config_dir().map(|d| d.join("recents.json"))
}

#[tauri::command(async)]
pub fn read_recents() -> Result<Option<String>, String> {
    let Some(path) = recents_path() else {
        return Ok(None);
    };
    match fs::read_to_string(&path) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Could not read {}: {e}", path.display())),
    }
}

#[tauri::command(async)]
pub fn write_recents(contents: String) -> Result<(), String> {
    let path = recents_path().ok_or("Could not locate your config directory")?;
    write_atomic(&path, contents.as_bytes())
}

// --- Open-with ---------------------------------------------------------------------

/// The openable file paths in a command line, ignoring the executable and any
/// flags. Used for the launch argv and again for a second instance's argv.
///
/// A relative path is resolved against `cwd`, the directory the launch was
/// made from: a second instance hands its argv to the running process, whose
/// own working directory is somewhere else entirely.
pub fn flow_paths_in(args: &[String], cwd: &Path) -> Vec<String> {
    args.iter()
        .skip(1)
        .filter(|a| !a.starts_with('-'))
        .map(|a| cwd.join(a))
        .filter(|p| p.is_file())
        .map(|p| p.to_string_lossy().into_owned())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The frontend reads `flowsDir`. Serde defaults to the field name, so
    /// without the camelCase rename this struct silently hands over
    /// `flows_dir`, the frontend reads undefined, and every new flow is
    /// created with no directory. Nothing in the type system catches that -
    /// only this does.
    #[test]
    fn paths_cross_the_wire_in_camel_case() {
        let json = serde_json::to_value(FlowPaths {
            flows_dir: "/home/a/Documents/ebb".into(),
            home: "/home/a".into(),
        })
        .unwrap();

        assert_eq!(json["flowsDir"], "/home/a/Documents/ebb");
        assert_eq!(json["home"], "/home/a");
        assert!(json.get("flows_dir").is_none());
    }

    fn tmpdir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("ebb-flowfile-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_flow_name_becomes_a_portable_file_name() {
        assert_eq!(portable_stem("Round 1: Aff"), "Round 1- Aff");
        assert_eq!(portable_stem("a<b>c\"d|e?f*g"), "a-b-c-d-e-f-g");
        assert_eq!(portable_stem("trailing. "), "trailing");
        assert_eq!(portable_stem("nul"), "nul_");
        assert_eq!(portable_stem("Com1.round"), "Com1_.round");
        assert_eq!(portable_stem("aux .1"), "aux_ .1");
        assert_eq!(portable_stem("Console"), "Console");
        assert_eq!(portable_stem("..."), "");
    }

    #[test]
    fn a_relative_launch_path_resolves_against_the_launch_dir() {
        let dir = tmpdir("relative");
        fs::write(dir.join("r.ebb"), "{}").unwrap();
        let args = vec!["ebb".to_string(), "r.ebb".to_string()];
        let found = flow_paths_in(&args, &dir);
        assert_eq!(
            found,
            vec![dir.join("r.ebb").to_string_lossy().into_owned()]
        );
    }

    #[test]
    fn a_transient_lock_is_retried_until_it_clears() {
        let mut calls = 0;
        let out = retry_while(
            |_| true,
            || {
                calls += 1;
                if calls < 3 {
                    Err(std::io::Error::from_raw_os_error(32))
                } else {
                    Ok(calls)
                }
            },
        );
        assert_eq!(out.unwrap(), 3);
    }

    #[test]
    fn a_lasting_or_real_error_is_reported() {
        let mut calls = 0;
        let held = retry_while(
            |_| true,
            || -> std::io::Result<()> {
                calls += 1;
                Err(std::io::Error::from_raw_os_error(32))
            },
        );
        assert!(held.is_err());
        assert_eq!(calls, 8, "gives up instead of spinning");

        calls = 0;
        let real = retry_while(
            |_| false,
            || -> std::io::Result<()> {
                calls += 1;
                Err(std::io::Error::from_raw_os_error(5))
            },
        );
        assert!(real.is_err());
        assert_eq!(calls, 1);
    }

    #[test]
    fn atomic_write_leaves_no_temp_file() {
        let dir = tmpdir("atomic");
        let path = dir.join("round.ebb");
        write_atomic(&path, b"{\"version\":3}").unwrap();

        assert_eq!(fs::read_to_string(&path).unwrap(), "{\"version\":3}");
        let leftovers: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|n| n.ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty(), "left behind {leftovers:?}");
    }

    /// The name is a debater's to type, and a create takes one right up to the
    /// filesystem's limit.
    #[test]
    fn a_flow_with_the_longest_name_can_still_be_saved() {
        let dir = tmpdir("longname");
        for stem in ["n".repeat(251), format!("n{}", "\u{e9}".repeat(125))] {
            let path = create_flow_file(
                dir.to_string_lossy().into_owned(),
                format!("{stem}.ebb"),
                "first".into(),
            )
            .unwrap();
            write_flow_file(path.clone(), "second".into(), None).unwrap();
            assert_eq!(fs::read_to_string(&path).unwrap(), "second");
        }
    }

    #[test]
    fn atomic_write_replaces_without_truncating() {
        let dir = tmpdir("replace");
        let path = dir.join("round.ebb");
        write_atomic(&path, b"first").unwrap();
        write_atomic(&path, b"second").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "second");
    }

    #[test]
    fn create_never_overwrites_an_existing_flow() {
        let dir = tmpdir("create");
        let d = dir.to_string_lossy().into_owned();

        let first =
            create_flow_file(d.clone(), "policy-2026-07-25.ebb".into(), "a".into()).unwrap();
        let second =
            create_flow_file(d.clone(), "policy-2026-07-25.ebb".into(), "b".into()).unwrap();

        assert!(first.ends_with("policy-2026-07-25.ebb"));
        assert!(second.ends_with("policy-2026-07-25-2.ebb"));
        assert_eq!(fs::read_to_string(&first).unwrap(), "a");
        assert_eq!(fs::read_to_string(&second).unwrap(), "b");
    }

    /// `dir` is a boundary, not a suggestion. A joined round's suggested name
    /// is derived from a remote peer's document, and `Path::join` treats an
    /// absolute name as a replacement for `dir` and concatenates a climbing one
    /// verbatim, so the reduction has to happen before the join.
    #[test]
    fn create_cannot_escape_the_directory() {
        let dir = tmpdir("escape");
        let d = dir.to_string_lossy().into_owned();

        for (name, want) in [
            ("../../../../tmp/climb", "climb.ebb"),
            ("/tmp/absolute", "absolute.ebb"),
            ("sub/nested", "nested.ebb"),
        ] {
            let path = create_flow_file(d.clone(), name.into(), "x".into()).unwrap();
            assert_eq!(Path::new(&path).parent(), Some(dir.as_path()), "{name}");
            assert!(path.ends_with(want), "{name} landed at {path}");
        }

        // Nothing usable is left after reduction, so the create is refused
        // rather than silently rewritten into some other name.
        for name in ["..", "/", "", ".", ".ebb"] {
            let err = create_flow_file(d.clone(), name.into(), "x".into()).unwrap_err();
            assert_eq!(err, "Not a flow name", "{name}");
        }
    }

    /// The temp sibling is created, never opened through. A link planted at
    /// that path by another process running as the user would otherwise carry
    /// the flow's bytes into whatever it points at.
    #[cfg(unix)]
    #[test]
    fn atomic_write_refuses_a_planted_temp_symlink() {
        let dir = tmpdir("tmplink");
        let target = dir.join("secret");
        fs::write(&target, "secret").unwrap();
        std::os::unix::fs::symlink(&target, dir.join(".round.ebb.tmp")).unwrap();

        let path = dir.join("round.ebb");
        write_atomic(&path, b"flow").unwrap();

        assert_eq!(fs::read_to_string(&target).unwrap(), "secret");
        assert_eq!(fs::read_to_string(&path).unwrap(), "flow");
    }

    #[test]
    fn reading_a_missing_flow_is_not_an_error() {
        let dir = tmpdir("missing");
        let path = dir.join("gone.ebb").to_string_lossy().into_owned();
        assert!(read_flow_file(path).unwrap().is_none());
    }

    /// The cap is checked by stat, so it costs nothing on a real flow and the
    /// oversized case never allocates the string it is protecting against.
    #[test]
    fn reading_refuses_a_file_too_large_to_be_a_flow() {
        let dir = tmpdir("oversize");
        let path = dir.join("huge.ebb");
        // Sparse, so the test does not actually write 64 MiB.
        fs::File::create(&path)
            .unwrap()
            .set_len(64 * 1024 * 1024 + 1)
            .unwrap();

        let Err(err) = read_flow_file(path.to_string_lossy().into_owned()) else {
            panic!("read a file past the cap");
        };
        assert!(err.ends_with("is too large to be a flow"), "{err}");
    }

    #[test]
    fn a_guarded_write_refuses_a_file_changed_underneath_it() {
        let dir = tmpdir("conflict");
        let path = dir.join("round.ebb").to_string_lossy().into_owned();

        let stamp = write_flow_file(path.clone(), "mine".into(), None).unwrap();

        // Something else rewrites the file. Timestamps are compared with a
        // one-second tolerance, so the stamp has to move well past that.
        std::thread::sleep(std::time::Duration::from_millis(20));
        fs::write(&path, "theirs").unwrap();
        filetime_forward(&path, 5.0);

        let err = write_flow_file(path.clone(), "mine again".into(), Some(stamp)).unwrap_err();
        assert!(err.starts_with(CONFLICT), "{err}");
        // The other writer's content survives a refusal.
        assert_eq!(fs::read_to_string(&path).unwrap(), "theirs");

        // Forcing is how "keep mine" gets through.
        write_flow_file(path.clone(), "mine again".into(), None).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "mine again");
    }

    #[test]
    fn a_guarded_write_accepts_an_untouched_file() {
        let dir = tmpdir("noconflict");
        let path = dir.join("round.ebb").to_string_lossy().into_owned();

        let stamp = write_flow_file(path.clone(), "one".into(), None).unwrap();
        write_flow_file(path.clone(), "two".into(), Some(stamp)).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "two");
    }

    /// Push a file's modification time `secs` into the future, so a test does
    /// not have to sleep past the comparison tolerance.
    fn filetime_forward(path: &str, secs: f64) {
        let meta = fs::metadata(path).unwrap();
        let later = meta.modified().unwrap() + std::time::Duration::from_secs_f64(secs);
        let file = fs::OpenOptions::new().write(true).open(path).unwrap();
        file.set_modified(later).unwrap();
    }

    #[test]
    fn argv_keeps_only_real_files() {
        let dir = tmpdir("argv");
        let flow = dir.join("round.ebb");
        fs::write(&flow, "{}").unwrap();
        let flow = flow.to_string_lossy().into_owned();

        let args = vec![
            "/Applications/ebb.app/Contents/MacOS/ebb".to_string(),
            "--flag".to_string(),
            dir.join("absent.ebb").to_string_lossy().into_owned(),
            flow.clone(),
        ];
        assert_eq!(flow_paths_in(&args, Path::new("/")), vec![flow]);
    }
}
