//! Exclusive per-instance leases: one holder per instance id, released on drop.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};

/// Why a lease is held; also what a refused caller is told.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Purpose {
    Launching,
    Provisioning,
    Running,
    /// Any other write operation (rename, delete, ...), named for diagnostics.
    Other(&'static str),
}

/// The instance is already leased.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Busy {
    pub holder: Purpose,
}

#[derive(Default)]
pub struct LeaseRegistry {
    held: Mutex<HashMap<String, Purpose>>,
}

impl LeaseRegistry {
    pub fn new() -> Arc<Self> {
        Arc::new(Self::default())
    }

    /// Claims `id` for `purpose`, or reports who holds it.
    pub fn acquire(self: &Arc<Self>, id: &str, purpose: Purpose) -> Result<Lease, Busy> {
        let mut held = self.lock();
        if let Some(&holder) = held.get(id) {
            return Err(Busy { holder });
        }
        held.insert(id.to_string(), purpose);
        Ok(Lease { registry: Arc::clone(self), id: id.to_string() })
    }

    /// Current holder's purpose, if any. Read-only: it claims nothing.
    pub fn holder(&self, id: &str) -> Option<Purpose> {
        self.lock().get(id).copied()
    }

    // A panic while holding the lock must not leave every instance stuck busy.
    fn lock(&self) -> MutexGuard<'_, HashMap<String, Purpose>> {
        self.held.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// Proof of holding an instance. Dropping it releases the instance.
pub struct Lease {
    registry: Arc<LeaseRegistry>,
    id: String,
}

impl Lease {
    pub fn id(&self) -> &str {
        &self.id
    }

    /// Changes the stated purpose without letting go of the instance.
    pub fn set_purpose(&self, purpose: Purpose) {
        self.registry.lock().insert(self.id.clone(), purpose);
    }
}

impl Drop for Lease {
    fn drop(&mut self) {
        self.registry.lock().remove(&self.id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn second_acquire_is_refused_with_the_holder() {
        let reg = LeaseRegistry::new();
        let _lease = reg.acquire("a", Purpose::Launching).unwrap();
        assert_eq!(reg.acquire("a", Purpose::Other("rename")).err(), Some(Busy { holder: Purpose::Launching }));
    }

    #[test]
    fn drop_releases() {
        let reg = LeaseRegistry::new();
        drop(reg.acquire("a", Purpose::Running).unwrap());
        assert_eq!(reg.holder("a"), None);
        assert!(reg.acquire("a", Purpose::Running).is_ok());
    }

    #[test]
    fn set_purpose_keeps_the_claim() {
        let reg = LeaseRegistry::new();
        let lease = reg.acquire("a", Purpose::Launching).unwrap();
        lease.set_purpose(Purpose::Running);
        assert_eq!(reg.holder("a"), Some(Purpose::Running));
        assert!(reg.acquire("a", Purpose::Launching).is_err());
    }

    #[test]
    fn ids_and_registries_are_independent() {
        let reg = LeaseRegistry::new();
        let _a = reg.acquire("a", Purpose::Running).unwrap();
        assert!(reg.acquire("b", Purpose::Running).is_ok());
        assert!(LeaseRegistry::new().acquire("a", Purpose::Running).is_ok());
    }

    #[test]
    fn lease_moves_across_threads_and_releases_there() {
        let reg = LeaseRegistry::new();
        let lease = reg.acquire("a", Purpose::Running).unwrap();
        std::thread::spawn(move || drop(lease)).join().unwrap();
        assert_eq!(reg.holder("a"), None);
    }

    #[test]
    fn a_panic_while_leased_still_releases() {
        let reg = LeaseRegistry::new();
        let r = Arc::clone(&reg);
        let _ = std::thread::spawn(move || {
            let _lease = r.acquire("a", Purpose::Running).unwrap();
            panic!("boom");
        })
        .join();
        assert_eq!(reg.holder("a"), None);
        assert!(reg.acquire("a", Purpose::Running).is_ok());
    }
}
