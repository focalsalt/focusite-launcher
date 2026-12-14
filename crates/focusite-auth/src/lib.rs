//! Focusite Auth: Microsoft OAuth 2.0 PKCE, Xbox Live token exchange, and offline entitlement gate.

pub mod dpapi;
mod file_store;
pub mod friends;
pub mod keyring_store;
pub mod oauth;
pub mod offline_gate;
pub mod profile;
pub mod xbox;

#[derive(Debug, thiserror::Error)]
pub enum AuthError {
    #[error("Network request failed: {0}")]
    Network(#[from] reqwest::Error),

    #[error("JSON serialization failed: {0}")]
    Json(#[from] serde_json::Error),

    #[error("Authentication failed: {0}")]
    AuthFailed(String),

    #[error("Missing MICROSOFT_CLIENT_ID in .env or environment variables")]
    MissingClientId,

    #[error("User does not own Minecraft Java Edition")]
    NoMinecraftEntitlement,

    #[error("Offline play forbidden: no cached valid Microsoft credentials found")]
    OfflineForbidden,

    #[error("Keyring credential store error: {0}")]
    KeyringError(String),
}

impl AuthError {
    /// The request did not get an answer worth believing (no network yet, a timeout, rate limiting, a server error),
    /// so a login must not be called expired because of it.
    pub fn is_transient(&self) -> bool {
        match self {
            AuthError::Network(_) => true,
            AuthError::AuthFailed(msg) => msg.contains("HTTP 429") || msg.contains("HTTP 5"),
            _ => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_missing_answers_are_transient() {
        assert!(AuthError::AuthFailed("Fetch Minecraft profile failed with HTTP 503 Service Unavailable".into()).is_transient());
        assert!(AuthError::AuthFailed("Fetch Minecraft profile failed with HTTP 429 Too Many Requests".into()).is_transient());
        assert!(!AuthError::AuthFailed("Fetch Minecraft profile failed with HTTP 401 Unauthorized".into()).is_transient());
        assert!(!AuthError::AuthFailed("Refresh Microsoft OAuth token failed: invalid_grant".into()).is_transient());
        assert!(!AuthError::NoMinecraftEntitlement.is_transient());
    }

    #[test]
    fn test_auth_error_display() {
        let err = AuthError::NoMinecraftEntitlement;
        assert_eq!(err.to_string(), "User does not own Minecraft Java Edition");

        let offline_err = AuthError::OfflineForbidden;
        assert_eq!(
            offline_err.to_string(),
            "Offline play forbidden: no cached valid Microsoft credentials found"
        );

        let keyring_err = AuthError::KeyringError("Access denied".into());
        assert_eq!(
            keyring_err.to_string(),
            "Keyring credential store error: Access denied"
        );
    }
}
