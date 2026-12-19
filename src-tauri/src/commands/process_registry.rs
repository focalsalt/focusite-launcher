//! Running game processes: who is running, its pid and account, and how to stop it.

use super::instance::validate_safe_id;
use focusite_core::process::terminate_process_tree;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

/// Active game processes mapped by instance ID -> RunningProcessInfo (PID, account ID, account name).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RunningProcessInfo {
    pub pid: u32,
    pub instance_id: String,
    #[serde(rename = "accountId", default, skip_serializing_if = "Option::is_none")]
    pub account_id: Option<String>,
    #[serde(rename = "accountName", default, skip_serializing_if = "Option::is_none")]
    pub account_name: Option<String>,
}

/// Never held across an await.
struct Registry(Mutex<HashMap<String, RunningProcessInfo>>);

impl Registry {
    fn new() -> Self {
        Self(Mutex::new(HashMap::new()))
    }

    fn insert(&self, info: RunningProcessInfo) -> Result<(), String> {
        self.0.lock().map_err(|e| e.to_string())?.insert(info.instance_id.clone(), info);
        Ok(())
    }

    fn remove(&self, instance_id: &str) {
        if let Ok(mut map) = self.0.lock() {
            map.remove(instance_id);
        }
    }

    /// Removes the record only if it still belongs to `pid`; a relaunched instance keeps its new record.
    fn remove_if_pid(&self, instance_id: &str, pid: u32) {
        if let Ok(mut map) = self.0.lock() {
            if map.get(instance_id).is_some_and(|p| p.pid == pid) {
                map.remove(instance_id);
            }
        }
    }

    fn get(&self, instance_id: &str) -> Result<Option<RunningProcessInfo>, String> {
        Ok(self.0.lock().map_err(|e| e.to_string())?.get(instance_id).cloned())
    }

    fn list(&self) -> Result<Vec<RunningProcessInfo>, String> {
        Ok(self.0.lock().map_err(|e| e.to_string())?.values().cloned().collect())
    }

    fn count(&self) -> usize {
        self.0.lock().map(|m| m.len()).unwrap_or(0)
    }

    /// Empties the map and returns the pids that were in it.
    fn drain_pids(&self) -> Result<Vec<u32>, String> {
        let mut map = self.0.lock().map_err(|e| e.to_string())?;
        let pids = map.values().map(|p| p.pid).collect();
        map.clear();
        Ok(pids)
    }
}

static PROCESSES: LazyLock<Registry> = LazyLock::new(Registry::new);

/// Records a started game. Invariant: every registered id holds a lease (any purpose) until `unregister` runs.
pub fn register(info: RunningProcessInfo) -> Result<(), String> {
    PROCESSES.insert(info)
}

/// Forgets an instance; must run before its lease is released.
pub fn unregister(instance_id: &str) {
    PROCESSES.remove(instance_id);
}

/// Checks if any game instance is currently running in the background.
pub fn has_running_instances() -> bool {
    PROCESSES.count() > 0
}

/// Forcefully terminates all running Minecraft instances and clears tracking.
pub async fn kill_all_running_instances() -> Result<(), String> {
    for pid in PROCESSES.drain_pids()? {
        let _ = terminate_process_tree(pid).await;
    }
    Ok(())
}

#[tauri::command]
pub fn get_instance_running_status(instance_id: String) -> Result<Option<RunningProcessInfo>, String> {
    validate_safe_id(&instance_id)?;
    PROCESSES.get(&instance_id)
}

#[tauri::command]
pub fn get_running_instances() -> Result<Vec<RunningProcessInfo>, String> {
    PROCESSES.list()
}

#[tauri::command]
pub async fn kill_instance(instance_id: String) -> Result<(), String> {
    validate_safe_id(&instance_id)?;
    let Some(pid) = PROCESSES.get(&instance_id)?.map(|p| p.pid) else {
        return Err("E_NOT_RUNNING".into());
    };
    terminate_process_tree(pid)
        .await
        .map_err(|e| format!("E_KILL_FAILED: {}: {}", pid, e))?;
    PROCESSES.remove_if_pid(&instance_id, pid);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn info(id: &str, pid: u32) -> RunningProcessInfo {
        RunningProcessInfo { pid, instance_id: id.into(), account_id: Some("acc-001".into()), account_name: Some("TestUser".into()) }
    }

    #[test]
    fn registry_lifecycle_and_overwrite() {
        let r = Registry::new();
        r.insert(info("a", 1)).unwrap();
        r.insert(info("b", 2)).unwrap();
        assert_eq!(r.get("a").unwrap().map(|p| p.pid), Some(1));
        assert_eq!(r.list().unwrap().len(), 2);
        r.insert(info("a", 3)).unwrap();
        assert_eq!(r.count(), 2);
        assert_eq!(r.get("a").unwrap().map(|p| p.pid), Some(3));
        r.remove("a");
        assert!(r.get("a").unwrap().is_none());
        let mut pids = r.drain_pids().unwrap();
        pids.sort();
        assert_eq!(pids, vec![2]);
        assert_eq!(r.count(), 0);
    }
}

#[cfg(test)]
mod edge_tests {
    use super::*;
    use std::sync::Arc;

    fn info(id: &str, pid: u32) -> RunningProcessInfo {
        RunningProcessInfo { pid, instance_id: id.into(), account_id: None, account_name: None }
    }

    #[test]
    fn remove_if_pid_keeps_relaunched_record() {
        let r = Registry::new();
        r.insert(info("a", 2)).unwrap();
        r.remove_if_pid("a", 1);
        assert_eq!(r.get("a").unwrap().map(|p| p.pid), Some(2));
        r.remove_if_pid("a", 2);
        assert!(r.get("a").unwrap().is_none());
    }

    #[test]
    fn remove_unknown_and_double_remove_are_noops() {
        let r = Registry::new();
        r.remove("none");
        r.insert(info("a", 1)).unwrap();
        r.remove("a");
        r.remove("a");
        assert_eq!(r.count(), 0);
        assert!(r.drain_pids().unwrap().is_empty());
    }

    #[test]
    fn concurrent_insert_remove_ends_consistent() {
        let r = Arc::new(Registry::new());
        let hs: Vec<_> = (0..8u32)
            .map(|t| {
                let r = Arc::clone(&r);
                std::thread::spawn(move || {
                    for n in 0..200u32 {
                        let id = format!("i{}-{}", t, n);
                        r.insert(info(&id, t * 1000 + n)).unwrap();
                        if n % 2 == 0 {
                            r.remove(&id);
                        }
                    }
                })
            })
            .collect();
        for h in hs {
            h.join().unwrap();
        }
        assert_eq!(r.count(), 800);
        assert_eq!(r.list().unwrap().len(), 800);
    }

    #[test]
    fn poisoned_registry_reports_errors_not_panics() {
        let r = Arc::new(Registry::new());
        let r2 = Arc::clone(&r);
        let _ = std::thread::spawn(move || {
            let _g = r2.0.lock().unwrap();
            panic!("poison");
        })
        .join();
        assert!(r.insert(info("a", 1)).is_err());
        assert!(r.get("a").is_err());
        assert!(r.list().is_err());
        assert_eq!(r.count(), 0);
        r.remove("a");
    }
}
