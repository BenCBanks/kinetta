#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 ]]; then
  echo "Usage: run_browser_shard.sh 1|2|3|4|5|6" >&2
  exit 2
fi

NODE_PATH="${NODE_PATH:-dev/tests/browser/node_modules}" node "$PWD/dev/tests/minified_bundle_guard.cjs"

case "$1" in
  1)
    node dev/tests/interval_voice_ui.cjs
    node dev/tests/navigation_ui.cjs
    node dev/tests/asset_cache_ui.cjs
    python3 dev/tests/explore_fixture.py
    node dev/tests/lazy_route_ui.cjs
    node dev/tests/explore_hints_ui.cjs
    node dev/tests/fitness_ui.cjs
    node dev/tests/heatmap_ui.cjs
    node dev/tests/profile_card_ui.cjs
    python3 dev/tests/weight_progress_fixture.py
    PHASE=after node dev/tests/weight_progress_ui.cjs
    node dev/tests/weight_progress_actions.cjs
    node dev/tests/weight_progress_journeys.cjs
    node dev/tests/weight_undo_ui.cjs
    python3 dev/tests/inline_reactions_fixture.py
    PHASE=after node dev/tests/inline_reactions_ui.cjs
    node dev/tests/inline_reactions_actions.cjs
    node dev/tests/comments_sheet_states_ui.cjs
    node dev/tests/member_limits_ui.cjs
    ;;
  2)
    node dev/tests/top_chips_ui.cjs
    node dev/tests/track_ready_map_ui.cjs
    node dev/tests/activity_home_ui.cjs
    KINETTA_ACTIVITY_MONTHS_ONLY=1 \
      KINETTA_ACTIVITY_CASE=typical-390-light,typical-390-dark,typical-330-light,typical-330-dark \
      node dev/tests/activity_home_ui.cjs
    KINETTA_MAP_INTERACTIONS=1 KINETTA_SHOTS=/tmp/kinetta-map-media node dev/tests/activity_map_card_ui.cjs
    node dev/tests/food_entry_ui.cjs
    node dev/tests/food_removal_ui.cjs
    python3 dev/tests/food_memory_fixture.py
    node dev/tests/food_memory_ui.cjs
    node dev/tests/plan_ui.cjs
    ;;
  3)
    node dev/tests/friends_ui.cjs
    node dev/tests/back_navigation_ui.cjs
    node dev/tests/personal_notifications_ui.cjs
    node dev/tests/notification_settings_ui.cjs
    node dev/tests/recaps_ui.cjs
    KINETTA_PUBLIC_CARD_CASE=qr node dev/tests/public_card_ui.cjs
    python3 dev/tests/insights_fixture.py
    node dev/tests/insights_ui.cjs
    node dev/tests/goals_ui.cjs
    ;;
  4)
    node dev/tests/shell_ui.cjs
    node dev/tests/kit_chart_ui.cjs
    node dev/tests/password_visibility_ui.cjs
    node dev/tests/password_retry_ui.cjs
    python3 dev/tests/signup_uniqueness_fixture.py
    node dev/tests/signup_uniqueness_ui.cjs
    node dev/tests/first_run_welcome_ui.cjs
    node dev/tests/welcome_polish_ui.cjs
    node dev/tests/community_ui.cjs
    KINETTA_GROUPS_UPDATES_ONLY=1 node dev/tests/groups_ui.cjs
    KINETTA_GROUP_CHALLENGE_CREATE_ONLY=1 node dev/tests/groups_ui.cjs
    UI_BROWSER=webkit KINETTA_GROUP_CHALLENGE_CREATE_ONLY=1 node dev/tests/groups_ui.cjs
    node dev/tests/progress_ui.cjs
    ;;
  5)
    node dev/tests/nutrition_ui.cjs
    node dev/tests/nutrition_readout_ui.cjs
    node dev/tests/sheet_motion_ui.cjs
    python3 dev/tests/admin_features_fixture.py
    node dev/tests/admin_features_ui.cjs
    python3 dev/tests/feature_collection_fixture.py
    node dev/tests/feature_collection_ui.cjs
    node dev/tests/lift_compact_ui.cjs
    node dev/tests/lift_ui.cjs
    node dev/tests/lift_lazy_route_ui.cjs
    node dev/tests/recipes_compact_ui.cjs
    ;;
  6)
    node dev/tests/track_home_ui.cjs
    node dev/tests/activity_upload_ui.cjs
    node dev/tests/track_review_recovery_ui.cjs
    node dev/tests/activity_detail_ui.cjs
    node dev/tests/media_routes_ui.cjs
    node dev/tests/notification_edit_ui.cjs
    export KINETTA_JOURNEY_DEADLINE_MS=$(( $(date +%s%3N) + 300000 ))
    timeout --kill-after=5s 300s bash -e -c '
      python3 dev/tests/journeys_prepare.py
      node dev/tests/journeys.cjs
      KINETTA_JOURNEY_CASE=activity-detail-back KINETTA_JOURNEY_THEME=dark KINETTA_JOURNEY_REPORT="/tmp/$KINETTA_PROJECT-journeys-dark-report.json" node dev/tests/journeys.cjs
      node dev/tests/links.cjs
    '
    ;;
  *)
    echo "Unknown browser shard: $1" >&2
    exit 2
    ;;
esac
