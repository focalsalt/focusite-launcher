//! Minecraft subprocess execution, stream piping, and process lifecycle management.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use tokio::process::Command;

/// Builder for launching Minecraft child processes.
#[derive(Debug, Clone)]
pub struct ProcessLauncher {
    pub java_path: PathBuf,
    pub jvm_args: Vec<String>,
    pub main_class: String,
    pub game_args: Vec<String>,
    pub working_dir: PathBuf,
}

impl ProcessLauncher {
    pub fn new(java_path: PathBuf, working_dir: PathBuf, main_class: String) -> Self {
        Self {
            java_path,
            jvm_args: Vec::new(),
            main_class,
            game_args: Vec::new(),
            working_dir,
        }
    }

    /// Spawns the child process with structured arguments and piped stdio.
    pub fn spawn(&self) -> Result<tokio::process::Child, std::io::Error> {
        let mut cmd = Command::new(&self.java_path);
        cmd.current_dir(&self.working_dir);
        cmd.args(&self.jvm_args);
        cmd.arg(&self.main_class);
        cmd.args(&self.game_args);
        cmd.stdout(Stdio::piped());
        cmd.stderr(Stdio::piped());

        cmd.spawn()
    }

    /// Spawns a child process with a flat list of arguments and custom environment variables.
    pub fn spawn_direct_with_env(
        java_path: &Path,
        working_dir: &Path,
        arguments: &[String],
        env_vars: Option<&std::collections::HashMap<String, String>>,
    ) -> Result<tokio::process::Child, std::io::Error> {
        let mut cmd = Command::new(java_path);
        cmd.current_dir(working_dir);
        if let Some(envs) = env_vars {
            for (k, v) in envs {
                cmd.env(k, v);
            }
        }
        cmd.args(arguments);
        cmd.stdout(Stdio::piped());
        cmd.stderr(Stdio::piped());
        #[cfg(windows)]
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW: no console flash for java.exe

        cmd.spawn()
    }
}

/// Blocking tree kill, for `Drop`: a cancelled future cannot await anything.
pub fn kill_process_tree_blocking(pid: u32) {
    #[cfg(windows)]
    let mut cmd = {
        use std::os::windows::process::CommandExt;
        let mut cmd = std::process::Command::new("taskkill");
        cmd.args(["/PID", &pid.to_string(), "/T", "/F"]);
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        cmd
    };
    #[cfg(not(windows))]
    let mut cmd = {
        let mut cmd = std::process::Command::new("kill");
        cmd.args(["-9", &pid.to_string()]);
        cmd
    };
    let _ = cmd.output();
}

/// Terminates a process tree cleanly given its process ID.
pub async fn terminate_process_tree(pid: u32) -> Result<(), std::io::Error> {
    #[cfg(windows)]
    let mut cmd = {
        let mut cmd = Command::new("taskkill");
        cmd.args(["/PID", &pid.to_string(), "/T", "/F"]);
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        cmd
    };
    #[cfg(not(windows))]
    let mut cmd = {
        let mut cmd = Command::new("kill");
        cmd.args(["-9", &pid.to_string()]);
        cmd
    };

    let status = cmd.status().await?;
    // taskkill exits with 128 and kill with 1 when the process is already gone, which is the goal.
    let already_gone = if cfg!(windows) { status.code() == Some(128) } else { status.code() == Some(1) };
    if status.success() || already_gone {
        Ok(())
    } else {
        Err(std::io::Error::other(format!("exit status {status}")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_process_launcher_construction() {
        let launcher = ProcessLauncher::new(
            PathBuf::from("javaw.exe"),
            PathBuf::from("C:/game"),
            "net.minecraft.client.main.Main".into(),
        );
        assert_eq!(launcher.main_class, "net.minecraft.client.main.Main");
        assert_eq!(launcher.working_dir, PathBuf::from("C:/game"));
    }
}
