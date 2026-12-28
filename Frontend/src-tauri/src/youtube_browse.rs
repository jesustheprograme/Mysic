//! Lista de vídeos de un canal de YouTube en español, pedida desde el equipo del usuario.
//!
//! El servidor de Mysic habla con YouTube en inglés (decisión del backend: así `youtubei.js` reconoce las secciones de
//! YouTube Music), y los títulos de los vídeos de la sección ASMR salen en inglés. La web de YouTube sí devuelve el
//! título en español con `hl=es`, pero el navegador no puede llamarla (CORS). Este módulo solo hace esa petición, a un
//! único endpoint (`/youtubei/v1/browse`) y con tres campos permitidos: no es un proxy abierto.

use std::sync::OnceLock;
use std::time::Duration;

const ENDPOINT: &str = "https://www.youtube.com/youtubei/v1/browse?prettyPrint=false";
const USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const MAX_BODY_BYTES: usize = 4 * 1024 * 1024;
const ALLOWED_FIELDS: &[&str] = &["browseId", "params", "continuation"];

fn client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .user_agent(USER_AGENT)
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(10))
            .build()
            .expect("cliente HTTP de YouTube")
    })
}

/// Cuerpo de la petición: solo los campos permitidos del que manda la interfaz, más el contexto en español.
fn request_body(raw: &str) -> Result<serde_json::Value, String> {
    let input: serde_json::Value = serde_json::from_str(raw).map_err(|_| "BODY_INVALID".to_string())?;
    let input = input.as_object().ok_or_else(|| "BODY_INVALID".to_string())?;
    let mut body = serde_json::Map::new();
    for field in ALLOWED_FIELDS {
        if let Some(value) = input.get(*field).and_then(|value| value.as_str()) {
            body.insert((*field).to_string(), serde_json::Value::String(value.to_string()));
        }
    }
    if body.is_empty() {
        return Err("BODY_INVALID".to_string());
    }
    body.insert(
        "context".to_string(),
        serde_json::json!({ "client": {
            "clientName": "WEB",
            "clientVersion": "2.20250101.00.00",
            "hl": "es",
            "gl": "ES",
        } }),
    );
    Ok(serde_json::Value::Object(body))
}

#[tauri::command]
pub async fn youtube_browse_es(body: String) -> Result<String, String> {
    let body = request_body(&body)?;
    let response = client().post(ENDPOINT).json(&body).send().await.map_err(|error| {
        if error.is_timeout() { "TIMEOUT".to_string() } else { "NETWORK".to_string() }
    })?;
    if !response.status().is_success() {
        return Err(format!("HTTP_{}", response.status().as_u16()));
    }
    let bytes = response.bytes().await.map_err(|_| "NETWORK".to_string())?;
    if bytes.len() > MAX_BODY_BYTES {
        return Err("TOO_LARGE".to_string());
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

#[cfg(test)]
mod tests {
    use super::request_body;

    #[test]
    fn keeps_only_allowed_fields_and_adds_spanish_context() {
        let body = request_body(r#"{"browseId":"UC1","params":"p","url":"https://evil","context":{"x":1}}"#).unwrap();
        assert_eq!(body["browseId"], "UC1");
        assert_eq!(body["params"], "p");
        assert!(body.get("url").is_none());
        assert_eq!(body["context"]["client"]["hl"], "es");
        assert_eq!(body["context"]["client"]["gl"], "ES");
    }

    #[test]
    fn rejects_empty_or_invalid_bodies() {
        assert!(request_body("no es json").is_err());
        assert!(request_body(r#"{"url":"x"}"#).is_err());
        assert!(request_body("[]").is_err());
    }
}
