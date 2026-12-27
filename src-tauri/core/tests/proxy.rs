//! Alone in its file, because it changes the environment of the whole process.

use std::sync::Arc;

use leadflow_core::{
    Actor,
    ai::{
        AiError, ProviderKind,
        providers::{self, ProviderInput, Secrets},
        secrets::{Secret, SecretStore},
    },
    db,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
};

struct NoStore;

impl SecretStore for NoStore {
    fn get(&self, _: &str) -> Result<Option<Secret>, AiError> {
        Ok(None)
    }
    fn set(&self, _: &str, _: &Secret) -> Result<(), AiError> {
        Ok(())
    }
    fn delete(&self, _: &str) -> Result<(), AiError> {
        Ok(())
    }
}

/// Plain http with a key is only allowed to this computer, so such a request
/// must not leave it through a proxy.
#[tokio::test]
async fn requests_to_this_computer_skip_the_system_proxy() {
    let proxy = TcpListener::bind("127.0.0.1:0").await.unwrap();
    // SAFETY: this is the only test in the process, and its runtime has one thread.
    unsafe {
        std::env::set_var("HTTP_PROXY", format!("http://{}", proxy.local_addr().unwrap()));
        std::env::remove_var("NO_PROXY");
        std::env::remove_var("no_proxy");
    }
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", server.local_addr().unwrap());
    tokio::spawn(async move {
        let (mut socket, _) = server.accept().await.unwrap();
        let _ = socket.read(&mut [0; 4096]).await.unwrap();
        let reply = "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 11\r\n\r\n{\"data\":[]}";
        socket.write_all(reply.as_bytes()).await.unwrap();
    });

    let dir = tempfile::tempdir().unwrap();
    let pool = db::open(&dir.path().join("test.db")).await.unwrap();
    let secrets: Secrets = Arc::new(NoStore);
    let input = ProviderInput {
        name: "Local".into(),
        kind: ProviderKind::Ollama,
        base_url: Some(url),
        api_key: None,
        timeout_secs: 5,
        enabled: true,
    };
    let id = providers::save(&pool, &secrets, &Actor::User, None, input).await.unwrap();
    tokio::select! {
        result = providers::test(&pool, &secrets, &id) => assert!(result.unwrap().is_empty()),
        _ = proxy.accept() => panic!("the request went to the proxy"),
    }
}
