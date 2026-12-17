use std::time::Duration;

use tauri::{Emitter, Manager};

pub mod application;
pub mod commands;
pub mod domain;
pub mod events;
pub mod infrastructure;
pub mod os;

// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    #[cfg(all(desktop, not(debug_assertions)))]
    {
        builder = builder.enable_macos_default_menu(false);
    }

    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            crate::os::single_instance::handle_second_instance(app, args, cwd);
        }));
    }

    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(crate::os::autostart::arguments()),
        ));
    }

    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_notification::init());
    }

    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let mock_mode_enabled = crate::application::dev_overlay::current_mock_mode_requested();
            let mock_mode = crate::application::dev_overlay::DevMockMode::new(mock_mode_enabled);
            let mock_urls = if mock_mode_enabled {
                Some(
                    crate::application::dev_overlay::mock_integration_urls_from_env()
                        .map_err(std::io::Error::other)?,
                )
            } else {
                None
            };
            app.manage(mock_mode);

            #[cfg(target_os = "macos")]
            crate::os::notifications::setup();
            #[cfg(all(desktop, any(debug_assertions, target_os = "macos")))]
            crate::os::menu::setup(app)?;

            #[cfg(desktop)]
            crate::os::tray::setup(app)?;

            let app_data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&app_data_dir)?;
            let database_path = if mock_mode_enabled {
                crate::infrastructure::db::reset_mock_database_file(&app_data_dir)?
            } else {
                app_data_dir.join(crate::infrastructure::db::DATABASE_FILENAME)
            };
            let pool = tauri::async_runtime::block_on(crate::infrastructure::db::open_database(
                &database_path,
            ))?;
            let retention_settings = tauri::async_runtime::block_on(crate::application::data_retention::settings(&pool))
                .map_err(std::io::Error::other)?;
            tauri::async_runtime::block_on(crate::application::data_retention::configure_logs(&retention_settings));
            crate::application::logging::initialize(&app_data_dir);
            tauri::async_runtime::block_on(crate::application::data_retention::configure_logs(&retention_settings));
            if mock_mode_enabled {
                tauri::async_runtime::block_on(
                    crate::application::dev_overlay::seed_mock_settings(&pool, mock_urls.as_ref()),
                )
                .map_err(std::io::Error::other)?;
                tauri::async_runtime::block_on(
                    crate::application::ai::initialize_mock_cli_providers(&pool),
                )
                .map_err(std::io::Error::other)?;
                let startup_app = app.handle().clone();
                tauri::async_runtime::block_on(async {
                    let monitors = crate::application::task_tracker::list_monitors(&pool).await?;
                    for monitor in monitors {
                        crate::application::task_tracker::check_now(
                            &pool,
                            &startup_app,
                            &monitor.id,
                        )
                        .await?;
                    }
                    Ok::<(), String>(())
                })
                .map_err(std::io::Error::other)?;
            }
            tauri::async_runtime::block_on(crate::application::ai::initialize_request_queue(&pool))
                .map_err(std::io::Error::other)?;
            tauri::async_runtime::block_on(
                crate::application::developer_review::initialize_review_state(&pool),
            )
            .map_err(std::io::Error::other)?;
            tauri::async_runtime::block_on(crate::application::token_burner::recover_interrupted(&pool))
                .map_err(std::io::Error::other)?;
            if !mock_mode_enabled
                && tauri::async_runtime::block_on(
                    crate::commands::integrations::preload_all_credentials(&pool),
                )
                .is_err()
            {
                eprintln!("Configured credential preload failed");
            }
            app.manage(crate::commands::presenter::PresenterState::default());
            let update_state = crate::application::updates::UpdateAvailabilityState::default();
            app.manage(update_state.clone());
            #[cfg(desktop)]
            if !mock_mode_enabled && !cfg!(debug_assertions) {
                let update_app = app.handle().clone();
                tauri::async_runtime::spawn(
                    crate::application::updates::run_background_update_checks(
                        update_app,
                        update_state,
                    ),
                );
            }
            app.manage(pool.clone());
            if !mock_mode_enabled {
                tauri::async_runtime::spawn(crate::application::data_retention::run_background_cleanup(pool.clone()));
            }
            app.manage(crate::application::release_notes::ReleaseNotesRequestState::default());
            if !mock_mode_enabled {
                tauri::async_runtime::spawn(
                    crate::application::release_notes::run_background_prefetch(app.handle().clone()),
                );
            }
            app.manage(std::sync::Arc::new(crate::application::token_burner::TokenBurnerRuntime::default()));
            if !mock_mode_enabled {
                let background_pool = pool.clone();
                let background_app = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                let notifier = crate::os::notifications::NativeNotificationAdapter::new(background_app.clone());
                // App initialization owns the first health/snapshot pass. Starting the
                // recurring worker after one interval avoids duplicate keyring prompts and
                // duplicate provider requests during startup.
                tokio::time::sleep(Duration::from_secs(300)).await;
                loop {
                    match crate::commands::integrations::refresh_all_integration_health_background(&background_pool).await {
                        Ok(integrations) => {
                            let _ = background_app.emit("integrations_health_refreshed", integrations);
                        }
                        Err(_) => {
                            eprintln!("Integration health background refresh failed");
                        }
                    }
                    let (auto_review_enabled, authored_auto_review_enabled) = crate::application::developer::get_pull_request_review_settings(&background_pool)
                        .await
                        .map(|settings| (settings.auto_review_enabled, settings.authored_auto_review_enabled))
                        .unwrap_or((false, false));
                    match crate::application::developer::sync_my_pull_requests_with_notifications(
                        &background_pool,
                        0,
                        100,
                    )
                    .await
                    {
                        Ok((page, notifications)) => {
                            let _ = background_app.emit("pull_request_review_updated", page.clone());
                            let notifications = if auto_review_enabled {
                                let mut review_tasks = Vec::new();
                                for notification in notifications {
                                    let pull_request = page.values.iter().find(|pull_request| {
                                        pull_request.integration_id == notification.integration_id
                                            && pull_request.project_key == notification.project_key
                                            && pull_request.repository_slug == notification.repository_slug
                                            && pull_request.pull_request_id == notification.pull_request_id
                                    }).cloned();
                                    let Some(pull_request) = pull_request else {
                                        continue;
                                    };
                                    let review_pool = background_pool.clone();
                                    let review_app = background_app.clone();
                                    review_tasks.push(tauri::async_runtime::spawn(async move {
                                        let request = crate::application::developer_review::request_from_pull_request(&pull_request);
                                        let reviewed = crate::application::developer_review::run_review_before_notification(
                                            &review_pool,
                                            &review_app,
                                            request,
                                        )
                                        .await
                                        .is_ok();
                                        (notification, reviewed)
                                    }));
                                }
                                let mut ready = Vec::new();
                                for task in review_tasks {
                                    if let Ok((notification, true)) = task.await {
                                        if let Some(latest_commit) = notification.latest_commit.clone() {
                                            let marked = crate::application::developer::mark_auto_review_completed(
                                                &background_pool,
                                                &notification.integration_id,
                                                &notification.project_key,
                                                &notification.repository_slug,
                                                &notification.pull_request_id,
                                                &latest_commit,
                                            )
                                            .await;
                                            if marked.unwrap_or(false) {
                                                ready.push(notification);
                                            }
                                        }
                                    }
                                }
                                ready
                            } else {
                                notifications
                            };
                            if crate::application::general::review_notifications_enabled(&background_pool)
                                .await
                                .unwrap_or(false)
                            {
                                for notification in notifications {
                                    let title = match notification.activity {
                                        crate::application::developer::PullRequestActivity::New => {
                                            "New pull request for review"
                                        }
                                        crate::application::developer::PullRequestActivity::Updated => {
                                            "Pull request updated"
                                        }
                                        crate::application::developer::PullRequestActivity::Read => continue,
                                    };
                                    let body = format!(
                                        "{}/{} #{} — {}",
                                        notification.project_key,
                                        notification.repository_slug,
                                        notification.pull_request_id,
                                        notification.title,
                                    );
                                    if let Err(error) = crate::os::notifications::NotificationAdapter::notify(
                                        &notifier,
                                        title,
                                        &body,
                                        &notification.key,
                                    ) {
                                        eprintln!("Review notification delivery failed: {error}");
                                    }
                                }
                            }
                        }
                        Err(error) => {
                            eprintln!("Pull request background sync failed: {}", error.code);
                        }
                    }
                    match crate::application::authored_pull_requests::sync_authored_pull_requests_with_notifications(
                        &background_pool,
                        0,
                        100,
                    )
                    .await
                    {
                        Ok((page, notifications)) => {
                            let _ = background_app.emit("my_pull_requests_updated", page.clone());
                            let ready_notifications = if authored_auto_review_enabled {
                                let mut review_tasks = Vec::new();
                                let mut ready = Vec::new();
                                for notification in notifications {
                                    if !notification.auto_review {
                                        ready.push((notification, None));
                                        continue;
                                    }
                                    let Some(pull_request) = page.values.iter().find(|pull_request| {
                                        pull_request.integration_id == notification.integration_id
                                            && pull_request.project_key == notification.project_key
                                            && pull_request.repository_slug == notification.repository_slug
                                            && pull_request.pull_request_id == notification.pull_request_id
                                    }).cloned() else {
                                        continue;
                                    };
                                    let Some(latest_commit) = notification.latest_commit.clone() else {
                                        continue;
                                    };
                                    let review_pool = background_pool.clone();
                                    let review_app = background_app.clone();
                                    review_tasks.push(tauri::async_runtime::spawn(async move {
                                        let request = crate::application::developer_review::request_from_pull_request(&pull_request);
                                        let reviewed = crate::application::developer_review::run_review_before_notification(
                                            &review_pool,
                                            &review_app,
                                            request,
                                        )
                                        .await;
                                        (notification, latest_commit, reviewed)
                                    }));
                                }
                                for task in review_tasks {
                                    if let Ok((notification, latest_commit, Ok(review))) = task.await {
                                        let marked = crate::application::authored_pull_requests::mark_authored_auto_review_completed(
                                            &background_pool,
                                            &notification.integration_id,
                                            &notification.key,
                                            &latest_commit,
                                        )
                                        .await;
                                        if marked.unwrap_or(false) {
                                            ready.push((notification, Some(review)));
                                        }
                                    }
                                }
                                ready
                            } else {
                                notifications
                                    .into_iter()
                                    .map(|notification| (notification, None))
                                    .collect()
                            };
                            if crate::application::general::authored_notifications_enabled(&background_pool)
                                .await
                                .unwrap_or(false)
                            {
                                for (notification, review) in ready_notifications {
                                    let ai_verdict = review
                                        .as_ref()
                                        .and_then(|value| value.result.as_ref())
                                        .map(|result| match result.verdict {
                                            crate::application::developer_review::PullRequestReviewVerdict::Ok => "Approved",
                                            crate::application::developer_review::PullRequestReviewVerdict::NeedsChanges => "Needs work",
                                        });
                                    let title = if let Some(verdict) = ai_verdict {
                                        format!("AI review completed — {verdict}")
                                    } else if notification.needs_action {
                                        "Changes requested on your pull request".to_owned()
                                    } else {
                                        match notification.activity {
                                            crate::application::developer::PullRequestActivity::New => {
                                                "New activity on your pull request".to_owned()
                                            }
                                            crate::application::developer::PullRequestActivity::Updated => {
                                                "Pull request review updated".to_owned()
                                            }
                                            crate::application::developer::PullRequestActivity::Read => continue,
                                        }
                                    };
                                    let body = if let Some(verdict) = ai_verdict {
                                        format!(
                                            "{}/{} #{} — {} · AI verdict: {verdict}",
                                            notification.project_key,
                                            notification.repository_slug,
                                            notification.pull_request_id,
                                            notification.title,
                                        )
                                    } else {
                                        format!(
                                            "{}/{} #{} — {}",
                                            notification.project_key,
                                            notification.repository_slug,
                                            notification.pull_request_id,
                                            notification.title,
                                        )
                                    };
                                    if let Err(error) = crate::os::notifications::NotificationAdapter::notify(
                                        &notifier,
                                        &title,
                                        &body,
                                        &notification.key,
                                    ) {
                                        eprintln!("Authored notification delivery failed: {error}");
                                    }
                                }
                            }
                        }
                        Err(error) => {
                            eprintln!("Authored pull request background sync failed: {}", error.code);
                        }
                    }
                    tokio::time::sleep(Duration::from_secs(300)).await;
                }
            });
            let task_tracker_pool = pool.clone();
            let task_tracker_app = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(30)).await;
                loop {
                    if let Err(error) = crate::application::task_tracker::poll_due_monitors(
                        &task_tracker_pool,
                        &task_tracker_app,
                    )
                    .await
                    {
                        eprintln!("Task Tracker background polling failed: {error}");
                    }
                    tokio::time::sleep(Duration::from_secs(30)).await;
                }
                });
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            crate::os::tray::handle_window_event(window, event);
        })
        .invoke_handler(tauri::generate_handler![
            commands::planning::jira_avatar_data,
            commands::ai_summary::ai_sprint_summary,
            commands::daily::daily_my_tasks,
            commands::daily::daily_team_workspace,
            commands::daily::daily_sprint_stats,
            commands::daily::daily_workspace_refresh,
            commands::daily::daily_issue_transitions,
            commands::daily::daily_issue_transition,
            commands::presenter::open_presenter_view,
            commands::presenter::update_presenter_view,
            commands::presenter::presenter_view_state,
            commands::presenter::close_presenter_view,
            greet,
            commands::developer::bitbucket_pull_request_unread_counts,
            commands::developer::bitbucket_my_pull_requests,
            commands::developer::bitbucket_my_pull_requests_refresh,
            commands::developer::bitbucket_authored_pull_requests,
            commands::developer::bitbucket_authored_pull_requests_refresh,
            commands::developer::authored_pull_request_mark_read,
            commands::developer::authored_pull_requests_mark_all_read,
            commands::developer::pull_request_review_start,
            commands::developer::pull_request_review_state,
            commands::developer::pull_request_review_states,
            commands::developer::pull_request_review_mark_read,
            commands::developer::pull_request_discussion_mark_read,
            commands::developer::pull_request_review_mark_all_read,
            commands::developer::pull_request_review_publish_comment,
            commands::developer::pull_request_review_comment_matches,
            commands::developer::pull_request_comment_discussions,
            commands::developer::pull_request_comment_discussion_send,
            commands::developer::pull_request_comment_discussion_decide,
            commands::developer::pull_request_review_set_decision,
            commands::developer::pull_request_review_remove_reviewer,
            commands::developer::bitbucket_search_users,
            commands::developer::bitbucket_search_projects,
            commands::developer::bitbucket_search_repositories,
            commands::developer::pull_request_review_settings,
            commands::developer::pull_request_review_instruction_rules,
            commands::developer::save_pull_request_review_instruction_rules,
            commands::developer::save_pull_request_review_settings,
            commands::dev_overlay::dev_overlay_enabled,
            commands::dev_overlay::dev_overlay_state,
            commands::dev_overlay::dev_overlay_set_jira_task_create_failure,
            commands::dev_overlay::dev_overlay_add_task,
            commands::dev_overlay::dev_overlay_add_subtask,
            commands::dev_overlay::dev_overlay_set_task_status,
            commands::dev_overlay::dev_overlay_add_pull_request,
            commands::dev_overlay::dev_overlay_reset_scenario,
            commands::app_badge::set_app_badge_count,
            commands::general::general_settings,
            commands::general::data_retention_settings,
            commands::general::data_retention_settings_save,
            commands::general::general_settings_save,
            commands::general::ai_review_attempts_save,
            commands::general::general_appearance_save,
            commands::general::general_button_style_save,
            commands::general::general_panel_style_save,
            commands::general::general_app_icon_style_save,
            commands::general::notification_test,
            commands::general::notification_request_permission,
            commands::general::notification_open_settings,
            commands::general::application_open_logs_directory,
            commands::microphone::microphone_permission_status,
            commands::microphone::microphone_request_permission,
            commands::microphone::microphone_open_settings,
            commands::updates::background_update_state,
            commands::updates::background_update_version,
            commands::updates::begin_update_check,
            commands::updates::record_update_check_result,
            commands::updates::release_notes_state,
            commands::updates::mark_release_notes_seen,
            commands::updates::list_update_release_notes_versions,
            commands::updates::list_release_notes_versions,
            commands::updates::load_release_note_version,
            commands::updates::load_available_update_release_notes,
            commands::create_task::ai_task_draft,
            commands::create_task::jira_task_team_members,
            commands::create_task::jira_task_create,
            commands::command_board::command_board_list,
            commands::command_board::command_board_save,
            commands::command_board::command_board_delete,
            commands::command_board::command_board_run,
            commands::command_board::command_board_terminal_preferences,
            commands::command_board::command_board_terminal_set,
            commands::confluence::confluence_search,
            commands::confluence::confluence_space_resolve,
            commands::ai::ai_settings,
            commands::ai::ai_prompt_settings,
            commands::ai::ai_prompt_settings_save,
            commands::ai::ai_review_fix_examples_save,
            commands::ai::agent_cli_diagnostics,
            commands::ai::ai_settings_save,
            commands::ai::save_ai_provider_concurrency,
            commands::ai::ai_action_settings_save,
            commands::ai::ai_openai_compatible_save,
            commands::ai::ai_provider_add,
            commands::ai::ai_cli_candidate_inspect,
            commands::ai::ai_provider_refresh,
            commands::ai::ai_provider_delete,
            commands::ai::voice_provider_add,
            commands::ai::voice_provider_delete,
            commands::ai::voice_transcribe,
            commands::ai_usage_statistics::ai_usage_statistics,
            commands::token_burner::token_burner_settings,
            commands::token_burner::token_burner_settings_save,
            commands::token_burner::token_burner_snapshot,
            commands::token_burner::token_burner_repositories,
            commands::token_burner::token_burner_ai_provider_summary,
            commands::token_burner::token_burner_start,
            commands::token_burner::token_burner_pause,
            commands::token_burner::token_burner_resume,
            commands::token_burner::token_burner_stop,
            commands::token_burner::token_burner_reset_daily_target,
            commands::token_burner::token_burner_integration_available,
            commands::inbox::inbox_list,
            commands::inbox::inbox_update_state,
            commands::integrations::integration_list,
            commands::integrations::integration_save,
            commands::integrations::integration_health_check,
            commands::integrations::integration_health_check_all,
            commands::integrations::integration_delete,
            commands::integrations::integration_set_enabled,
            commands::planning::managed_project_list,
            commands::planning::managed_project_save,
            commands::planning::managed_project_delete,
            commands::planning::planning_metadata_capabilities,
            commands::planning::planning_workspace_list,
            commands::planning::planning_managed_projects,
            commands::planning::planning_project_validate,
            commands::planning::planning_project_boards,
            commands::planning::planning_target_sprints,
            commands::planning::planning_epic_link_jql_preview,
            commands::planning::planning_workspace,
            commands::planning::planning_draft_save,
            commands::planning::planning_draft_remove,
            commands::planning::planning_team_presets,
            commands::planning::planning_team_preset_save,
            commands::planning::planning_team_preset_remove,
            commands::planning::planning_team_members,
            commands::planning::planning_team_members_configured,
            commands::planning::planning_team_members_sync,
            commands::planning::planning_team_members_search,
            commands::planning::planning_team_member_add,
            commands::planning::planning_team_member_remove,
            commands::planning::planning_team_member_reorder,
            commands::planning::planning_apply_and_lock,
            commands::task_tracker::task_tracker_list,
            commands::task_tracker::task_tracker_save,
            commands::task_tracker::task_tracker_save_export,
            commands::task_tracker::task_tracker_delete,
            commands::task_tracker::task_tracker_set_enabled,
            commands::task_tracker::task_tracker_set_sort,
            commands::task_tracker::task_tracker_validate_jql,
            commands::task_tracker::task_tracker_explain_cron,
            commands::task_tracker::task_tracker_generate_cron,
            commands::task_tracker::task_tracker_check_now,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app, _event| {
            if let tauri::RunEvent::Ready = _event {
                let app = _app.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(error) = crate::os::app_icon::restore_saved(app).await {
                        eprintln!("Application icon restore failed: {error}");
                    }
                });
            }
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                crate::os::tray::show_and_focus_main_window(_app);
            }
        });
}
