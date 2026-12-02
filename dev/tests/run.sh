#!/usr/bin/env bash
# Kinetta's test suite (made-up data, a throwaway copy only). Expects the app at $KINETTA_URL (default :8798), started
# by docker compose project $KINETTA_PROJECT (default "kinettatest") with GEMINI_API_KEY set to any placeholder, and the
# demo data loaded (dev/demo/seed.py, then dev/screenshots/stage.py). .github/workflows/tests.yml does all of that.
# Locally:
#   GEMINI_API_KEY=placeholder KINETTA_PORT=8798 docker compose -p kinettatest up -d --build
#   python3 dev/demo/gen_gpx.py /tmp/gpx 120 && KINETTA_URL=http://localhost:8798 python3 dev/demo/seed.py /tmp/gpx
#   KINETTA_URL=http://localhost:8798 python3 dev/screenshots/stage.py /tmp/gpx
#   dev/tests/run.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
export KINETTA_URL="${KINETTA_URL:-http://localhost:8798}"
P="${KINETTA_PROJECT:-kinettatest}"
MODE="${1:---full}"
[[ "$MODE" == --full || "$MODE" == --quick ]] || { echo "Use --quick or --full" >&2; exit 2; }

python3 dev/tests/test_asset_build.py
python3 dev/tests/test_homepage_simulator_webp.py
python3 dev/tests/test_ci_policy.py
python3 dev/tests/test_ci_tiering.py
python3 dev/tests/test_main_failure_watch.py
python3 mobile/scripts/test_listing.py
python3 dev/tests/test_journeys_guard.py
python3 dev/tests/test_reviewer.py
node dev/tests/test_link_contract.cjs
node --check dev/tests/journeys.cjs
node --check dev/tests/links.cjs
node --check dev/tests/asset_cache_ui.cjs
node --check dev/tests/garmin_connect_ui.cjs
node dev/tests/test_spacing_geometry.cjs
dev/tests/test_changed_map.sh
node --check dev/tests/spacing_audit.cjs
node --check dev/tests/test_spacing_dom.cjs

echo "== shared design tokens and contrast"
python3 dev/design/build_tokens.py --check
python3 dev/tests/test_design_manifest.py
python3 dev/tests/test_ui_inventory.py
python3 dev/design/build_content.py
python3 dev/tests/test_website_content.py
python3 dev/tests/ai_fingerprints.py
python3 dev/tests/test_plan_rules.py
python3 dev/evals/test_food_memory_score.py
python3 dev/evals/test_workout_review_report.py
python3 dev/evals/test_kit_gate.py
python3 dev/evals/test_kit_gate_resume.py
python3 dev/evals/test_kit_setting_smoke.py
python3 dev/evals/test_kit_polish_replay.py

echo "== syntax"
python3 -m py_compile app/*.py dev/demo/*.py dev/screenshots/*.py dev/tests/*.py
for f in app/static/*.js dev/screenshots/take.js; do node --check "$f"; done

echo "== native sync recovery (stand-in HealthKit, no health data)"
python3 dev/tests/test_native_ui_lifecycle.py
python3 dev/tests/test_native_tour.py
node dev/tests/test_boot.js
node dev/tests/test_explore_hints.js
node dev/tests/test_feature_usage.js

node dev/tests/test_progress_links.js
node dev/tests/test_energy_overview.js
node dev/tests/test_native_display.js
node --check dev/tests/navigation_ui.cjs
node --check dev/tests/boot_ui.cjs # real CSP/resource-failure checks run in the screenshot workflow
node --check dev/tests/contacts_settings_ui.cjs
node --check dev/tests/contacts_ui.cjs
node dev/tests/test_enrollment_entry.js
node dev/tests/test_first_day.js
node dev/tests/test_admin_logins.js
node dev/tests/test_admin_usage.js
node dev/tests/test_admin_tools.js
node dev/tests/test_friend_management.js
node dev/tests/test_map_contract.js
node dev/tests/test_map_late_layers.js

node dev/tests/test_recaps.js
node dev/tests/test_share_sheet.js
node dev/tests/test_recap_cache.js
node dev/tests/test_recap_loader.js
node --check dev/tests/recaps_ui.cjs
node dev/tests/test_milestones.js
node dev/tests/test_activity_milestone_loading.js
node dev/tests/test_notification_edit.js
python3 dev/tests/test_notification_removal.py
node --check dev/tests/notification_edit_ui.cjs
node dev/tests/test_activity_detail.js
node --check dev/tests/activity_detail_ui.cjs
node dev/tests/upload_hash.cjs
node --check dev/tests/activity_upload_ui.cjs
node dev/tests/test_map_failure.js
node dev/tests/test_challenges.js
node dev/tests/test_join_context.js
node dev/tests/test_route_drafts.js
node dev/tests/test_segment_assistance_ui.js
node dev/tests/test_temporary_login.js
node --check dev/tests/password_retry_ui.cjs
node dev/tests/test_plan_preparation.js
node --check dev/tests/plan_ui.cjs
node --check dev/tests/recipes_compact_ui.cjs
node dev/tests/test_track.js
node --check dev/tests/top_chips_ui.cjs
node dev/tests/test_track_review.js
node dev/tests/test_lift_summary.js
node dev/tests/test_lift_lifecycle.js
node --check dev/tests/lift_compact_ui.cjs
node --check dev/tests/lift_ui.cjs # rendered checks run in the screenshot workflow
node --check dev/tests/activity_ui.cjs
node --check dev/tests/edit_activity_ui.cjs # rendered checks run in the screenshot workflow
node --check dev/tests/tracking_ui.cjs
node --check dev/tests/map_feedback_ui.cjs
node --check dev/tests/track_ready_map_ui.cjs # rendered checks run in the screenshot workflow
node dev/tests/test_recipe_delete.js
node dev/tests/test_recipe_creation.js
node dev/tests/test_recipe_pending.js
node dev/tests/test_recipe_title_retry.js
node dev/tests/test_recipe_library_intent.js
node dev/tests/test_navigation_animation.js
node dev/tests/test_cancelled_navigation.js
node dev/tests/test_notification_rows.js
node dev/tests/test_native_display_diagnostics.js
python3 dev/tests/test_native_display_copy.py
node dev/tests/test_personal_notifications_ui.js
node --check dev/tests/personal_notifications_ui.cjs
node --check dev/tests/notification_settings_ui.cjs
node --check dev/tests/me_card_ui.cjs # rendered checks run in the screenshot workflow
node --check dev/tests/progress_ui.cjs
node --check dev/tests/progress_large_text_ui.cjs
node --check dev/tests/heatmap_ui.cjs
node --check dev/tests/fitness_ui.cjs
node --check dev/tests/profile_card_ui.cjs # rendered checks run in the screenshot workflow
node --check dev/tests/public_card_ui.cjs
node --check dev/tests/goals_ui.cjs # rendered checks run in the screenshot workflow
node dev/tests/test_track_native.js
node dev/tests/test_recording_sharing.js
node dev/tests/test_activity_sharing.js
node dev/tests/test_stationary_summary.js
node dev/tests/test_route_headline.js
node dev/tests/test_map_fullscreen.js
node dev/tests/test_back_navigation.js
node dev/tests/test_back_navigation_dom.js
node dev/tests/test_friends_presentation.js
node --check dev/tests/friends_ui.cjs
node --check dev/tests/back_navigation_ui.cjs
node dev/tests/test_native_sync.js
PYTHONPATH=. python3 dev/tests/test_notification_words.py
node dev/tests/test_native_pictures.js
node dev/tests/test_share_photo.js
node dev/tests/test_image_retry.js
node dev/tests/test_push_invitation.js
node dev/tests/test_kit_chat_ui.js
node --check dev/tests/kit_answer_ui.cjs
node --check dev/tests/kit_chart_ui.cjs
node --check dev/tests/kit_followups_voice_ui.cjs
node dev/tests/test_kit_memory_ui.js
node dev/tests/test_activity_sync_ui.js
python3 dev/tests/test_activity_food.py
python3 dev/tests/test_intervals.py
node dev/tests/test_interval_client.js
node --check dev/tests/interval_voice_ui.cjs
node dev/tests/test_combined_week_ui.js
node dev/tests/test_mileage_chart.js
node dev/tests/test_fitness_chart_controls.js
node dev/tests/test_prediction_help.js
python3 dev/tests/test_activity_chart.py
python3 dev/tests/test_track_fixture_clock.py

node dev/tests/test_workout_sync_status.js
node dev/tests/test_native_resting.js
node dev/tests/test_social_gestures.js
node dev/tests/test_reaction_picker.js
node --check dev/tests/inline_reactions_ui.cjs
node --check dev/tests/inline_reactions_actions.cjs
node dev/tests/test_social_data.js
node dev/tests/test_group_privacy.js
node dev/tests/test_semantic_colours.js
node dev/tests/test_card_taps.js
node dev/tests/test_ui_state.js
node dev/tests/test_social_profiles_ui.js
node dev/tests/test_weekly_recap.cjs
node dev/tests/test_profile_layout.js
node dev/tests/test_onboarding.js
node dev/tests/test_welcome.js
node dev/tests/test_home_food.js
node dev/tests/test_yesterday_meal.js
node dev/tests/test_home_loading.js
node dev/tests/test_sheet_motion.js
node dev/tests/test_navigation.js
node --check dev/tests/password_visibility_ui.cjs
node dev/tests/test_weight_navigation.js
node --check dev/tests/weight_progress_ui.cjs
node --check dev/tests/weight_progress_actions.cjs
node --check dev/tests/weight_progress_journeys.cjs
node dev/tests/test_settings_navigation.js
node dev/tests/test_confirm_sheet.js
node dev/tests/test_number_policy.js
node dev/tests/test_ui_clarity.js
python3 dev/tests/test_food_thread_facts.py
python3 dev/tests/test_weekly_food_review.py
python3 dev/tests/test_recipe_link.py
node dev/tests/test_async_reads.js
node dev/tests/test_paint_gate.js
node dev/tests/test_page_refresh.js
node dev/tests/test_food_refresh.js
node dev/tests/test_offline_queue.js
node dev/tests/test_client_uuid.js
node dev/tests/test_thread_outbox.js
node dev/tests/test_food_send_recovery.js
node dev/tests/test_food_chat_viewport.js
node dev/tests/test_food_review_strip.js
node --check dev/tests/food_entry_ui.cjs
node --check dev/tests/food_removal_ui.cjs
node dev/tests/test_pending_food_nutrition.js
node dev/tests/test_thread_privacy.js
node dev/tests/test_quick_food_visit.js
node dev/tests/test_thread_nutrients.js
node dev/tests/test_extra_nutrients.js
node dev/tests/test_recent_nutrients.js
node dev/tests/test_shared_recipes.js
node dev/tests/test_health_food_client.js
node dev/tests/test_food_entry.js
node dev/tests/test_food_numbers_ui.js
node dev/tests/test_food_upload_undo.js
python3 dev/tests/test_food_number_parser.py
python3 dev/tests/test_notification_removal.py
node dev/tests/test_health_session.js
node dev/tests/test_weekly_food_review.js
node dev/tests/test_thread_sources.js
node dev/tests/test_food_search.js
node dev/tests/test_manual_food_form.js
node dev/tests/test_custom_food_form.js
node dev/tests/test_food_remove.js
node dev/tests/test_feed_cache.js
node dev/tests/test_keyboard.js
node dev/tests/test_keyboard_nav.js

echo "== AI evaluation contracts (no model calls)"
python3 dev/evals/check.py

echo "== API"
cd dev/tests
if [[ "$MODE" == --quick ]]; then
  # Authentication/ownership plus the main activity, food and notification contracts.
  api_tests="test_expected_account test_social test_search test_share test_notify test_block test_unified_food test_account test_track test_health_details test_onboarding"
else
  api_tests="test_food_thread_receipts test_expected_account test_food_history test_cooking test_unified_food test_meal_chat test_social test_search test_share test_fixes test_notify test_block test_fulldays test_plans test_plan_launch_api test_cookchat test_weights test_account test_hardening test_photos test_lifts test_coach_tools test_profiles test_profile_layout test_profile_progress test_progress_overview test_chart_weeks test_track test_track_review test_interval_api test_phone_watch test_health_details test_add_map test_resting_energy test_onboarding test_food_thread test_food_thread_answers test_food_thread_log test_food_thread_phrasings test_food_thread_edit"
fi
for t in $api_tests; do python3 "$t.py"; done
cd ../..

docker compose -p "$P" exec -T app python - < dev/tests/account_data_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/test_member_limits.py
docker compose -p "$P" exec -T app python - < dev/tests/account_files_incontainer.py

docker compose -p "$P" exec -T app python - < dev/tests/test_contacts.py
docker compose -p "$P" exec -T app python - < dev/tests/contacts_blocks_incontainer.py

docker compose -p "$P" exec -T app python - < dev/tests/kit_history_store_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/kit_history_upgrade_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/plan_upgrade_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/kit_history_api_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/kit_goal_actions_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/kit_history_limits_incontainer.py

docker compose -p "$P" exec -T app python - < dev/tests/strava_import_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/legacy_upload_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/strava_archive_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/kit_comparison_incontainer.py

if [[ "$MODE" == --quick ]]; then echo "== quick unit/API checks passed"; exit 0; fi

echo "== in the app container"
docker compose -p "$P" exec -T app python - < dev/tests/framework_security_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/photo_safety_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/photo_replay_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/photo_replay_upgrade_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/image_work_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/food_photo_privacy_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/track_review_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/friend_count_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/retired_routes_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/map_config_incontainer.py

docker compose -p "$P" exec -T app python - < dev/tests/recaps_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/intervals_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/cook_clarification_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/route_matching_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/routes_segments_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/route_paths_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/segment_integrity_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/route_sharing_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/test_activity_overlap_dst.py
docker compose -p "$P" exec -T app python - < dev/tests/route_following_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/race_predictions_incontainer.py
cat dev/tests/coach_incontainer.py dev/tests/workout_review_fixtures.py | docker compose -p "$P" exec -T app python -
docker compose -p "$P" exec -T app python - < dev/tests/kit_conversation_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/kit_charts_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/kit_coaching_quality_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/kit_polish_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/kit_context_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/kit_context_chart_regressions_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/kit_claims_incontainer.py
docker compose -p "$P" cp dev/evals/fixtures/kit-final-wording.json app:/tmp/kit-final-wording.json
docker compose -p "$P" exec -T app python - < dev/tests/kit_final_wording_incontainer.py
docker compose -p "$P" cp dev/evals/fixtures/kit-weekly-live-replay.json app:/tmp/kit-weekly-live-replay.json
docker compose -p "$P" exec -T app python - < dev/tests/kit_weekly_safe_incontainer.py
docker compose -p "$P" cp dev/evals/fixtures/kit-ordinary-recovery.json app:/tmp/kit-ordinary-recovery.json
docker compose -p "$P" exec -T app python - < dev/tests/kit_recovery_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/kit_training_review_incontainer.py
docker compose -p "$P" cp dev/evals/fixtures/kit-training-review-replay.json app:/tmp/kit-training-review-replay.json
docker compose -p "$P" exec -T app python - < dev/tests/kit_record_counts_incontainer.py
docker compose -p "$P" cp dev/evals/fixtures/kit-release-claims.json app:/tmp/kit-release-claims.json
docker compose -p "$P" exec -T app python - < dev/tests/kit_release_claims_incontainer.py
docker compose -p "$P" cp dev/evals/fixtures/kit-gate-rest-heavy.json app:/tmp/kit-gate-rest-heavy.json
docker compose -p "$P" exec -T app python - < dev/tests/kit_gate_replay_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/kit_smoke_replay_incontainer.py
docker compose -p "$P" cp dev/evals/fixtures/kit-smoke2-rejections.json app:/tmp/kit-smoke2-fixtures.json
docker compose -p "$P" exec -T app python - < dev/tests/kit_truncation_incontainer.py
docker compose -p "$P" cp dev/evals/fixtures/kit-smoke3-nutrition.json app:/tmp/kit-smoke3-fixtures.json
docker compose -p "$P" exec -T app python - < dev/tests/kit_smoke2_incontainer.py
docker compose -p "$P" cp dev/evals/fixtures/kit-smoke4-replay.json app:/tmp/kit-smoke4-fixtures.json
docker compose -p "$P" exec -T app mkdir -p /tmp/kit-smoke4-evals
docker compose -p "$P" cp dev/evals/kit_weekly_fixtures.py app:/tmp/kit-smoke4-evals/kit_weekly_fixtures.py
docker compose -p "$P" exec -T app python - < dev/tests/kit_smoke4_incontainer.py
docker compose -p "$P" cp dev/evals/fixtures/kit-smoke5-replay.json app:/tmp/kit-smoke5-fixtures.json
docker compose -p "$P" exec -T app python - < dev/tests/kit_smoke5_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/health_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/resting_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/garmin_connect_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/native_push_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/warm_notifications_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/push_repair_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/daily_goals_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/ai_access_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/meal_chat_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/food_removal_contract_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/food_lookup_sizes_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/test_admin_portal.py
docker compose -p "$P" exec -T app python - < dev/tests/test_account_email.py
docker compose -p "$P" exec -T app python - < dev/tests/test_signup.py
docker compose -p "$P" exec -T app python - < dev/tests/signup_uniqueness_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/test_friend_links.py
docker compose -p "$P" exec -T app python - < dev/tests/privacy_save_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/test_admin_users.py
docker compose -p "$P" exec -T app python - < dev/tests/test_password_hashing.py
docker compose -p "$P" exec -T app python - < dev/tests/test_request_bodies.py
docker compose -p "$P" exec -T app python - < dev/tests/test_rate_limits.py

echo "== admin launch tools (fictional accounts, stand-in mail)"
docker compose -p "$P" exec -T app python - < dev/tests/test_admin_launch.py
docker compose -p "$P" exec -T app python - < dev/tests/test_admin_kit.py
docker compose -p "$P" exec -T app python - < dev/tests/test_request_log.py
docker compose -p "$P" exec -T app python - < dev/tests/test_request_log_bounds.py
docker compose -p "$P" exec -T app python - < dev/tests/test_devices.py
docker compose -p "$P" exec -T app python - < dev/tests/admin_usage_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/admin_features_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/reactions_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/test_photo_batches_corrections.py
docker compose -p "$P" exec -T app python - < dev/tests/food_photo_context_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/food_thread_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/food_thread_facts_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/food_thread_log_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/food_thread_edit_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/ai_budget_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/ai_service_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/food_thread_resolution_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/food_chat_quality_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/food_chat_understand_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/food_entry_review_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/food_memory_incontainer.py
docker compose -p "$P" cp dev/evals/food_eval_guard.py app:/tmp/food_eval_guard.py
docker compose -p "$P" exec -T app python - < dev/evals/test_food_eval_guard.py
docker compose -p "$P" exec -T app python - < dev/tests/pending_food_nutrition_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/food_thread_resolution_sql.py
docker compose -p "$P" exec -T app python - < dev/tests/food_thread_receipts_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/food_thread_kit_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/food_thread_daily_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/kit_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/kit_visits_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/kit_memory_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/kit_transport_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/kit_stream_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/kit_release_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/nutrition_copy_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/nutrition_insights_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/nutrition_checkin_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/recipe_import_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/recipe_review_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/recipe_estimate_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/recipe_imports_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/recipe_portion_undo_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/nutrients_source_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/nutrients_api_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/nutrients_pipeline_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/nutrients_range_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/weekly_food_review_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/shared_recipes_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/community_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/health_weights_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/health_weight_dst_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/health_nutrition_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/personal_notifications_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/food_numbers_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/food_upload_undo_incontainer.py

docker compose -p "$P" exec -T app python - < dev/tests/activity_food_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/health_weight_review_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/recipe_review_regressions_incontainer.py
echo "== separate recipe creation and explicit portions"
docker compose -p "$P" exec -T app python - < dev/tests/recipe_creation_incontainer.py
echo "== public card privacy, signup and requests"
docker compose -p "$P" exec -T app python - < dev/tests/cards_incontainer.py


echo "== stationary ride charts and HR sharing"
docker compose -p "$P" exec -T app python - < dev/tests/stationary_charts_incontainer.py
echo "== private milestones, silent imports and notification boundaries"
docker compose -p "$P" exec -T app python - < dev/tests/milestones_incontainer.py

echo "== aggregate challenge privacy and lifecycle"
docker compose -p "$P" exec -T app python - < dev/tests/challenges_incontainer.py
echo "== private group invitations, RLS, lifecycle and aggregate privacy"
docker compose -p "$P" exec -T app python - < dev/tests/groups_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/group_challenge_notice_upgrade_incontainer.py
docker compose -p "$P" exec -T app python - < dev/tests/database_helpers_incontainer.py

echo "== all passed"
