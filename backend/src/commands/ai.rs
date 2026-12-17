use crate::application::ai_prompts::{self, PromptAction, PromptSettings};
use sqlx::SqlitePool;
use tauri::{AppHandle, Emitter, State};

#[tauri::command]
pub async fn ai_prompt_settings(
    state: State<'_, SqlitePool>,
) -> Result<Vec<PromptSettings>, String> {
    ai_prompts::list(&state).await
}

#[tauri::command]
pub async fn ai_review_fix_examples_save(
    app: AppHandle,
    state: State<'_, SqlitePool>,
    enabled: bool,
) -> Result<PromptSettings, String> {
    let saved = ai_prompts::save_review_fix_examples(&state, enabled).await?;
    let _ = app.emit("ai_prompt_settings_changed", &saved);
    Ok(saved)
}

#[tauri::command]
pub async fn ai_prompt_settings_save(
    app: AppHandle,
    state: State<'_, SqlitePool>,
    action: PromptAction,
    instructions: Option<String>,
) -> Result<PromptSettings, String> {
    let saved = ai_prompts::save(&state, action, instructions).await?;
    let _ = app.emit("ai_prompt_settings_changed", &saved);
    Ok(saved)
}

use crate::application::ai::{
    self, AiSettings, AiSettingsPageDto, OpenAiCompatibleProviderSaveRequest,
};

#[tauri::command]
pub async fn ai_settings(state: State<'_, SqlitePool>) -> Result<AiSettingsPageDto, String> {
    ai::dto(&state).await
}

#[tauri::command]
pub async fn agent_cli_diagnostics() -> Result<Vec<ai::AiCliCandidateDiagnostic>, String> {
    tokio::task::spawn_blocking(ai::ai_cli_candidate_diagnostics)
        .await
        .map_err(|_| "failed to inspect local CLI paths".to_owned())
}

#[tauri::command]
pub async fn save_ai_provider_concurrency(
    state: State<'_, SqlitePool>,
    provider: ai::AiProviderId,
    provider_instance_id: Option<String>,
    max_concurrent_requests: u8,
) -> Result<(), String> {
    ai::save_provider_concurrency(
        &state,
        provider,
        provider_instance_id.as_deref(),
        max_concurrent_requests,
    )
    .await
}

#[tauri::command]
pub async fn ai_settings_save(
    state: State<'_, SqlitePool>,
    settings: AiSettings,
) -> Result<AiSettingsPageDto, ai::AiSettingsSaveError> {
    ai::save(&state, settings).await?;
    ai::dto(&state).await.map_err(Into::into)
}

#[tauri::command]
pub async fn ai_action_settings_save(
    app: AppHandle,
    state: State<'_, SqlitePool>,
    request: ai::ActionSettingsSaveRequest,
) -> Result<ai::ActionSettingsSaveResult, ai::AiSettingsSaveError> {
    let saved = ai::save_action_settings(&state, request).await?;
    if let Some(prompt) = &saved.prompt {
        let _ = app.emit("ai_prompt_settings_changed", prompt);
    }
    if let Some(prompt) = &saved.arbiter_prompt {
        let _ = app.emit("ai_prompt_settings_changed", prompt);
    }
    Ok(saved)
}

#[tauri::command]
pub async fn ai_openai_compatible_save(
    state: State<'_, SqlitePool>,
    request: OpenAiCompatibleProviderSaveRequest,
) -> Result<AiSettingsPageDto, String> {
    ai::save_openai_compatible_provider(&state, request).await
}

#[tauri::command]
pub async fn ai_provider_add(
    state: State<'_, SqlitePool>,
    provider: ai::AiProviderId,
) -> Result<AiSettingsPageDto, String> {
    ai::add_cli_provider(&state, provider).await
}

#[tauri::command]
pub async fn ai_cli_candidate_inspect(
    provider: ai::AiProviderId,
) -> Result<ai::AiProviderDto, String> {
    ai::inspect_cli_candidate(provider).await
}

#[tauri::command]
pub async fn ai_provider_refresh(
    state: State<'_, SqlitePool>,
    provider: ai::AiProviderId,
    instance_id: Option<String>,
) -> Result<ai::AiProviderDto, String> {
    ai::refresh_provider(&state, provider, instance_id).await
}

#[tauri::command]
pub async fn ai_provider_delete(
    state: State<'_, SqlitePool>,
    provider: ai::AiProviderId,
    instance_id: Option<String>,
) -> Result<AiSettingsPageDto, String> {
    ai::delete_provider(&state, provider, instance_id).await
}

#[tauri::command]
pub async fn voice_provider_add(
    state: State<'_, SqlitePool>,
    request: crate::application::voice::VoiceProviderAddRequest,
) -> Result<AiSettingsPageDto, String> {
    let provider_kind = match request.kind {
        crate::application::voice::VoiceProviderKind::GptTranscribe => "gpt-transcribe",
        crate::application::voice::VoiceProviderKind::OpenAiCompatible => "openai-compatible",
    };
    crate::application::logging::info(
        "voice.provider",
        "add_started",
        serde_json::json!({"provider_kind": provider_kind}),
    );
    crate::application::voice::add(&state, request).await?;
    match ai::dto(&state).await {
        Ok(settings) => {
            crate::application::logging::info(
                "voice.provider",
                "add_succeeded",
                serde_json::json!({"provider_kind": provider_kind}),
            );
            Ok(settings)
        }
        Err(error) => {
            crate::application::logging::error(
                "voice.provider",
                "add_failed",
                serde_json::json!({
                    "provider_kind": provider_kind,
                    "stage": "load_updated_settings",
                    "reason": "settings_dto_reload_failed",
                }),
            );
            Err(error)
        }
    }
}

#[tauri::command]
pub async fn voice_provider_delete(
    state: State<'_, SqlitePool>,
    id: String,
) -> Result<AiSettingsPageDto, String> {
    crate::application::voice::delete(&state, id).await?;
    ai::dto(&state).await
}

#[tauri::command]
pub async fn voice_transcribe(
    state: State<'_, SqlitePool>,
    request: crate::application::voice::TranscribeRequest,
) -> Result<crate::application::voice::Transcription, String> {
    crate::application::voice::transcribe(&state, request).await
}
