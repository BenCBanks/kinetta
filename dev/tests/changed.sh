#!/usr/bin/env bash
# Run CI browser checks for changed app screens against the already-seeded fit-worktree server.
set -euo pipefail
cd "$(dirname "$0")/../.."
BASE="${CHANGED_BASE:-origin/main}"
group_order="core assets food social challenge-share activity-detail challenges track lift plan progress profile admin welcome hints community cards standalone"
# Explicit path planning is independent of repository history. Diff-only focused
# mappings are reserved for real changed-screen runs, which have a base ref.
list_tests=0
if [[ "${1:-}" == --list-tests ]]; then list_tests=1; fi

caption_handoff_only() {
  local files expected patch edits line
  expected=$'app/static/challenges.js\napp/static/native.js\napp/static/share-art.js'
  files="$(git diff --name-only --no-renames "$BASE...HEAD" -- app/static | sort)"
  [[ "$files" == "$expected" ]] || return 1

  patch="$(git diff --unified=0 "$BASE...HEAD" -- app/static/native.js)"
  mapfile -t edits < <(grep -E '^[+-][^+-]' <<< "$patch" || true)
  [[ ${#edits[@]} -eq 2 && "${edits[0]}" == '-  N.shareActivityPicture = (image, destination, url = null) => P.KinettaActivityShare.share({image, destination, ...(url ? {url} : {})});' && "${edits[1]}" == '+  N.shareActivityPicture = (image, destination, url = null, caption = null) => P.KinettaActivityShare.share({image, destination, ...(url ? {url} : {}), ...(caption ? {caption} : {})});' ]] || return 1

  patch="$(git diff --unified=0 "$BASE...HEAD" -- app/static/share-art.js)"
  mapfile -t edits < <(grep -E '^[+-][^+-]' <<< "$patch" || true)
  [[ ${#edits[@]} -eq 6 ]] || return 1
  for line in "${edits[@]}"; do [[ "$line" =~ (deliver\(|Native\.shareActivityPicture|navigator\.share) ]] || return 1; done

  patch="$(git diff --unified=0 "$BASE...HEAD" -- app/static/challenges.js)"
  mapfile -t edits < <(grep -E '^[+-][^+-]' <<< "$patch" || true)
  [[ ${#edits[@]} -eq 5 ]] || return 1
  for line in "${edits[@]}"; do [[ "$line" =~ (invitationCaption|ShareArt\.deliver|return\{create,createForm) ]] || return 1; done
}
caption_only=0
if [[ $list_tests == 0 ]] && caption_handoff_only; then caption_only=1; fi

detail_reaction_css_only() {
  local files path patch edits line added removed
  files="$(git diff --name-only --no-renames "$BASE...HEAD" -- app/static | sort)"
  [[ "$files" == $'app/static/activity-detail.css\napp/static/style.css' ]] || return 1
  for path in app/static/activity-detail.css app/static/style.css; do
    patch="$(git diff --unified=0 "$BASE...HEAD" -- "$path")"
    mapfile -t edits < <(grep -E '^[+-][^+-]' <<< "$patch" || true)
    [[ ${#edits[@]} -eq 5 ]] || return 1
    added=0; removed=0
    for line in "${edits[@]}"; do
      [[ "$line" =~ (detail-social:has\(\.emoji-reactions\)|t-row:has\(\.activity-reactions\)|t-soc:has\(\.activity-reactions\)) ]] || return 1
      [[ "$line" == +* ]] && added=$((added + 1))
      [[ "$line" == -* ]] && removed=$((removed + 1))
    done
    [[ "$path" == app/static/style.css && $removed -eq 5 && $added -eq 0 ]] || [[ "$path" == app/static/activity-detail.css && $added -eq 5 && $removed -eq 0 ]] || return 1
  done
}
detail_reaction_only=0
if [[ $list_tests == 0 ]] && detail_reaction_css_only; then detail_reaction_only=1; fi

login_css_only() {
  local files index_patch style_patch login_patch selector
  files="$(git diff --name-only --no-renames "$BASE...HEAD" -- app/static | sort)"
  [[ "$files" == $'app/static/index.html\napp/static/login.css\napp/static/style.css' ]] || return 1
  index_patch="$(git diff --unified=0 "$BASE...HEAD" -- app/static/index.html)"
  [[ "$(grep -E '^[+-][^+-]' <<< "$index_patch" | sed 's/^[+-]//' )" == '<link rel="stylesheet" href="/static/login.css?v=__ASSET_HASH__">' ]] || return 1
  style_patch="$(git diff --unified=0 "$BASE...HEAD" -- app/static/style.css)"
  login_patch="$(git diff --unified=0 "$BASE...HEAD" -- app/static/login.css)"
  for selector in '.login-recovery {' '.login-recovery a {' '.login-recovery-status:empty' '.login-new {'; do grep -Fq "$selector" <<< "$login_patch" || return 1; done
  for selector in '-.login-recovery, .enrollment-email-links' '-.login-recovery a, .enrollment-email-links a' '-.login-recovery-status:empty, .resend-status:empty' '-.login-new {'; do grep -Fq -- "$selector" <<< "$style_patch" || return 1; done
}
login_css_only_change=0
if [[ $list_tests == 0 ]] && login_css_only; then login_css_only_change=1; fi

me_tools_css_only() {
  local files style_patch profile_patch removed added count
  files="$(git diff --name-only --no-renames "$BASE...HEAD" -- app/static | sort)"
  [[ "$files" == $'app/static/profile.css\napp/static/style.css' ]] || return 1
  style_patch="$(git diff --unified=0 "$BASE...HEAD" -- app/static/style.css)"
  profile_patch="$(git diff --unified=0 "$BASE...HEAD" -- app/static/profile.css)"
  removed="$(grep -E '^[+-][^+-]' <<< "$style_patch" | sed -n 's/^-//p')"
  added="$(grep -E '^[+-][^+-]' <<< "$profile_patch" | sed -n 's/^+//p')"
  count="$(grep -Ec '^[+-][^+-]' <<< "$style_patch")"
  [[ "$count" == 11 && "$removed" == "$added" ]] || return 1
  grep -Fq '.me-tools,.me-help-tools {' <<< "$added" || return 1
}
me_tools_css_only_change=0
if [[ $list_tests == 0 ]] && me_tools_css_only; then me_tools_css_only_change=1; fi
me_tools_mapping_active=0

food_css_only() {
  local files index_patch style_patch food_patch removed added
  files="$(git diff --name-only --no-renames "$BASE...HEAD" -- app/static | sort)"
  [[ "$files" == $'app/static/food.css\napp/static/index.html\napp/static/style.css' ]] || return 1
  index_patch="$(git diff --unified=0 "$BASE...HEAD" -- app/static/index.html)"
  [[ "$(grep -E '^[+-][^+-]' <<< "$index_patch" | sed 's/^[+-]//')" == '<link rel="stylesheet" href="/static/food.css?v=__ASSET_HASH__">' ]] || return 1
  style_patch="$(git diff --unified=0 "$BASE...HEAD" -- app/static/style.css)"
  food_patch="$(git diff --unified=0 "$BASE...HEAD" -- app/static/food.css)"
  removed="$(grep -E '^-[^-]' <<< "$style_patch" | sed 's/^-//')"
  added="$(grep -E '^[+][^+]' <<< "$food_patch" | sed 's/^+//')"
  [[ -n "$removed" && "$removed" == "$added" ]] || return 1
}
food_css_only_change=0
if [[ $list_tests == 0 ]] && food_css_only; then food_css_only_change=1; fi
food_css_mapping_active=0

activity_import_css_only() {
  local files index_patch style_removed import_added
  files="$(git diff --name-only --no-renames "$BASE...HEAD" -- app/static | sort)"
  [[ "$files" == $'app/static/activity-import.css\napp/static/index.html\napp/static/style.css' ]] || return 1
  index_patch="$(git diff --unified=0 "$BASE...HEAD" -- app/static/index.html)"
  [[ "$(grep -E '^[+-][^+-]' <<< "$index_patch" | sed 's/^[+-]//')" == '<link rel="stylesheet" href="/static/activity-import.css?v=__ASSET_HASH__">' ]] || return 1
  style_removed="$(git diff --unified=0 "$BASE...HEAD" -- app/static/style.css | grep -E '^-[^-]' | sed 's/^-//' || true)"
  import_added="$(git diff --unified=0 "$BASE...HEAD" -- app/static/activity-import.css | grep -E '^[+][^+]' | sed 's/^+//' || true)"
  [[ -n "$style_removed" && "$style_removed" == "$import_added" ]]
}
activity_import_css_only_change=0
activity_import_css_mapping_active=0
if [[ $list_tests == 0 ]] && activity_import_css_only; then activity_import_css_only_change=1; fi

map_path() {
  local path="$1" patterns pattern group scenes
  # Only these exact caption-forwarding hunks can use focused Activity coverage.
  if [[ "$caption_only" == 1 && ( "$path" == app/static/challenges.js || "$path" == app/static/native.js || "$path" == app/static/share-art.js ) ]]; then
    printf 'challenge-share|Activity\n'; return 0
  fi
  # Only the exact moved reaction selectors use focused Activity Detail coverage.
  if [[ "$detail_reaction_only" == 1 && ( "$path" == app/static/style.css || "$path" == app/static/activity-detail.css ) ]]; then
    printf 'activity-detail|Activity detail\n'; return 0
  fi
  if [[ "$login_css_only_change" == 1 && ( "$path" == app/static/index.html || "$path" == app/static/login.css || "$path" == app/static/style.css ) ]]; then
    printf 'welcome|\n'; return 0
  fi
  if [[ "$me_tools_mapping_active" == 1 && ( "$path" == app/static/style.css || "$path" == app/static/profile.css ) ]]; then
    printf 'profile|Me\n'; return 0
  fi
  if [[ "$food_css_mapping_active" == 1 && ( "$path" == app/static/index.html || "$path" == app/static/style.css || "$path" == app/static/food.css ) ]]; then
    printf 'food|Nutrition day,Add food,Recipes and foods,Nutrition Insights\n'; return 0
  fi
  if [[ "$activity_import_css_mapping_active" == 1 && ( "$path" == app/static/index.html || "$path" == app/static/style.css || "$path" == app/static/activity-import.css ) ]]; then
    printf 'track|Track ready\n'; return 0
  fi
  while IFS=';' read -r patterns group scenes; do
    IFS=',' read -ra candidates <<< "$patterns"
    for pattern in "${candidates[@]}"; do
      if [[ "$path" == $pattern ]]; then printf '%s|%s\n' "$group" "$scenes"; return 0; fi
    done
  done <<'MAP'
app/static/app.js,app/static/pages.js,app/static/index.html,app/static/boot.js,app/static/style.css,app/static/theme.css,app/static/fonts/*,app/static/appearance.js,app/static/back-navigation.js,app/static/keyboard.js,app/static/native.js,app/static/refresh.js,app/static/haptics.js,app/static/kit.js,app/static/kit-goal-ui.js;core;all
app/static/paint-gate.*;core;Home,Progress
app/static/food*.js,app/static/thread*.js,app/static/cook.js,app/static/recipe-import.js,app/static/food-entry.css,app/static/food.css,app/static/food-route.css,app/static/nutrition.css,app/static/recipes-ui.css,app/static/insights-ui.css,app/static/vendor/zxing.min.js;food;Nutrition day,Add food,Recipes and foods,Nutrition Insights
app/static/social.js,app/static/social-data.js,app/static/activity-detail.*,app/static/activity-home.css,app/static/comments-sheet-states.*,app/static/friends-ui.*,app/static/contacts-ui.*,app/static/challenges.*,app/static/challenge-public.js,app/static/media.js;social;Activity,Activity detail,Friends,Groups,Group create,Group empty roster,Group full roster,Invite acceptance,Activity photo viewer,Activity full map,Sharing & privacy
app/static/challenge-summary.js;challenges;Activity
app/static/track*.js,app/static/track-home.css,app/static/track-route.css,app/static/intervals.js,app/static/segments.js,app/static/maps.*,app/static/vendor/leaflet.*,app/static/vendor/protomaps-leaflet.js;track;Track ready,Activity detail,Activity full map
app/static/activity-import.css,app/static/activity-upload.js,app/static/upload-hash-worker.js;track;Track ready
app/static/lift*.js,app/static/lift-ui.css,app/static/lift-route.css;lift;Lifting with sets,Lifting blank sets
app/static/plan*.js,app/static/plan-ui.css,app/static/planner.js;plan;Me,Me Today plan,Track ready
app/static/discovery.js,app/static/heatmap-ui.css,app/static/milestones.*,app/static/recaps*,app/static/recap-editor.js,app/static/progress-routes.js,app/static/progress-route.css,app/static/share-art.js;progress;Progress,Fitness,Share progress
app/static/profile.*,app/static/notifications-ui.css,app/static/password-visibility.*,app/static/push-invitation.js,app/static/social-notifications.js;profile;Me,Settings,Notifications
app/static/settings-route.js;profile;Settings
app/static/admin*,app/static/feature-usage.js;admin;
app/static/welcome.js,app/static/onboarding.js,app/static/username-availability.*,app/static/email-account.*,app/static/login.css;welcome;
app/static/explore.js,app/static/guide-ui.css;hints;
app/static/community-terms.*;community;
app/static/cards.*,app/static/card-public.js,app/static/vendor/qrcode.js;cards;Me,Share card choices,Public link confirmation
app/static/standalone.css;standalone;
app/static/sw.js,app/static/manifest.webmanifest,app/static/favicon.svg,app/static/icon*,app/static/logo*,app/static/mark.svg,app/static/vendor/*LICENSE,app/static/vendor/*notices.txt;assets;
MAP
  return 1
}

check_paths() {
  local path mapped group scenes name contract_tests
  local scene_names=""
  local static_paths
  static_paths="$(printf '%s\n' "$@" | grep '^app/static/' | sort || true)"
  if [[ "$me_tools_css_only_change" == 1 && "$static_paths" == $'app/static/profile.css\napp/static/style.css' ]]; then
    me_tools_mapping_active=1
  else
    me_tools_mapping_active=0
  fi
  if [[ "$food_css_only_change" == 1 && "$static_paths" == $'app/static/food.css\napp/static/index.html\napp/static/style.css' ]]; then
    food_css_mapping_active=1
  else
    food_css_mapping_active=0
  fi
  if [[ "$activity_import_css_only_change" == 1 && "$static_paths" == $'app/static/activity-import.css\napp/static/index.html\napp/static/style.css' ]]; then
    activity_import_css_mapping_active=1
  else
    activity_import_css_mapping_active=0
  fi
  for path in "$@"; do
    [[ "$path" == app/static/* ]] || continue
    if ! mapped="$(map_path "$path")"; then echo "No changed-screen browser mapping for $path" >&2; return 1; fi
    group="${mapped%%|*}"; scenes="${mapped#*|}"
    [[ " ${group_order:-core assets food social track lift plan progress profile admin welcome hints community cards standalone} " == *" $group "* ]] || { echo "No changed-screen dispatch for $path ($group)." >&2; return 1; }
    if [[ -n "$scenes" && "$scenes" != all ]]; then
      IFS=',' read -ra names <<< "$scenes"
      for name in "${names[@]}"; do [[ ",$scene_names," == *",$name,"* ]] || scene_names="${scene_names:+$scene_names,}$name"; done
    fi
    printf '%s -> %s\n' "$path" "$group"
  done
  [[ -z "$scene_names" ]] || node - "$scene_names" <<'NODE'
const requested=process.argv[2].split(',');
const known=new Set(require('./dev/tests/spacing_screens.cjs').scenes({detail:{run:1},lift:{live:2,fresh_live:3}}).map(scene=>scene.name));
const missing=requested.filter(name=>!known.has(name));
if(missing.length){console.error('Unknown spacing scenes: '+missing.join(', '));process.exit(1);}
NODE
  contract_tests="$(python3 dev/tests/ui_contracts.py --tests-for "$@")"
  if [[ -n "$contract_tests" ]]; then
    while IFS= read -r name; do [[ -z "$name" ]] || printf 'contract test -> %s\n' "$name"; done <<< "$contract_tests"
  fi
}

ui_shard="${CHANGED_UI_SHARD:-1/1}"
[[ "$ui_shard" =~ ^([1-9][0-9]*)/([1-9][0-9]*)$ ]] || { echo "CHANGED_UI_SHARD must be INDEX/COUNT" >&2; exit 2; }
shard_index="${BASH_REMATCH[1]}"; shard_count="${BASH_REMATCH[2]}"
(( shard_index <= shard_count )) || { echo "CHANGED_UI_SHARD index exceeds count" >&2; exit 2; }
case "${1:-}" in
  --list-tests) list_tests=1; shift ;;
  --check-files) shift; check_paths "$@"; exit ;;
  --check-map) [[ $# -eq 1 ]] || { echo "Usage: changed.sh --check-map" >&2; exit 2; } ;;
  "") ;;
  *) echo "Usage: changed.sh [--check-map|--check-files path ...|--list-tests path ...]" >&2; exit 2 ;;
esac
if [[ $list_tests == 1 ]]; then
  changed="$(printf '%s\n' "$@")"
else
  git rev-parse --verify "$BASE" >/dev/null || { echo "Missing $BASE; fetch origin main before checking changed screens." >&2; exit 2; }
  changed="$( { git diff --name-only --no-renames "$BASE...HEAD"; git diff --name-only --no-renames HEAD; git diff --name-only --cached --no-renames; git ls-files --others --exclude-standard; } | sort -u )"
fi
[[ -n "$changed" ]] || { echo "No changes from $BASE."; exit 0; }
mapfile -t paths <<< "$changed"
contract_output="$(python3 dev/tests/ui_contracts.py --tests-for "${paths[@]}")"
contract_tests=()
if [[ -n "$contract_output" ]]; then mapfile -t contract_tests <<< "$contract_output"; fi
if [[ "${1:-}" == --check-map ]]; then check_paths "${paths[@]}"; echo "Changed app/static paths are mapped."; exit 0; fi

declare -A selected=() seen_scene=()
scenes=""; all_scenes=0; has_static=0
static_paths="$(printf '%s\n' "${paths[@]}" | grep '^app/static/' | sort || true)"
if [[ "$me_tools_css_only_change" == 1 && "$static_paths" == $'app/static/profile.css\napp/static/style.css' ]]; then
  me_tools_mapping_active=1
fi
if [[ "$food_css_only_change" == 1 && "$static_paths" == $'app/static/food.css\napp/static/index.html\napp/static/style.css' ]]; then
  food_css_mapping_active=1
fi
if [[ "$activity_import_css_only_change" == 1 && "$static_paths" == $'app/static/activity-import.css\napp/static/index.html\napp/static/style.css' ]]; then
  activity_import_css_mapping_active=1
fi
for path in "${paths[@]}"; do
  [[ "$path" == app/static/* ]] || continue
  has_static=1
  mapped="$(map_path "$path")" || { echo "No changed-screen browser mapping for $path" >&2; exit 1; }
  group="${mapped%%|*}"; group_scenes="${mapped#*|}"
  selected["$group"]=1
  if [[ "$group_scenes" == all ]]; then all_scenes=1
  elif [[ -n "$group_scenes" ]]; then
    IFS=',' read -ra scene_list <<< "$group_scenes"
    for scene in "${scene_list[@]}"; do
      [[ -n "${seen_scene[$scene]:-}" ]] && continue
      seen_scene["$scene"]=1; scenes="${scenes:+$scenes,}$scene"
    done
  fi
done
[[ $has_static == 1 ]] || { echo "No changed app/static screens; browser checks skipped."; exit 0; }

export KINETTA_URL="${KINETTA_URL:-http://localhost:8798}"
export KINETTA_PROJECT="${KINETTA_PROJECT:-kinettatest}"
export TZ="${TZ:-America/New_York}"
spacing_fixtures_prepared=0
if [[ $list_tests == 0 ]]; then
browser="${PLAYWRIGHT_NODE_MODULES:-$PWD/dev/tests/browser/node_modules}"
if ! NODE_PATH="$browser" node -e "require('playwright')" >/dev/null 2>&1; then npm ci --prefix "${browser%/node_modules}"; fi
if [[ -n "${PLAYWRIGHT_BROWSERS_PATH:-}" ]]; then "$browser/.bin/playwright" install chromium; else "$browser/.bin/playwright" install --with-deps chromium; fi

# CI's required spacing job checks every scene in parallel, including this map.
# Local invocations retain the audit; only the workflow opts out of duplication.
if [[ "${KINETTA_CHANGED_SPACING:-1}" == 1 ]] && [[ $all_scenes == 1 || -n "$scenes" ]]; then
  audit_tmp="$(mktemp -d /tmp/kinetta-changed-screens.XXXXXX)"
  trap 'result=$?; if [[ $result -eq 0 ]]; then rm -rf "$audit_tmp"; else echo "Changed-screen spacing evidence: $audit_tmp" >&2; fi; exit "$result"' EXIT
  export KINETTA_SPACING_FIXTURES="$audit_tmp/fixtures.json"
  export KINETTA_SPACING_REPORT="$audit_tmp/report.json"
  python3 dev/tests/spacing_prepare.py
  spacing_fixtures_prepared=1
  node dev/tests/test_spacing_geometry.cjs
  NODE_PATH="$browser" node dev/tests/test_spacing_dom.cjs
  if [[ $all_scenes == 1 ]]; then
    unset KINETTA_SPACING_SCREENS
    NODE_PATH="$browser" node dev/tests/spacing_audit.cjs
  else
    KINETTA_SPACING_SCREENS="$scenes" NODE_PATH="$browser" node dev/tests/spacing_audit.cjs
  fi
fi

fi

declare -A ran_ui=()
ui_index=0
run_ui() {
  [[ -z "${ran_ui[$1]:-}" ]] || return 0
  ran_ui["$1"]=1
  local assigned=$((ui_index % shard_count + 1))
  ui_index=$((ui_index + 1))
  [[ $assigned == "$shard_index" ]] || return 0
  if [[ $list_tests == 1 ]]; then printf 'UI: %s\n' "$1"; return; fi
  echo "Running changed-screen suite: $1 (shard $ui_shard)"
  case "$1" in
    loading_audit.cjs)
      # A selected suite owns its fixture dependency even when spacing is skipped
      # (Draft CI or no mapped scenes). Reuse only preparation from this run.
      if [[ ${spacing_fixtures_prepared:-0} != 1 ]]; then
        python3 dev/tests/spacing_prepare.py
        spacing_fixtures_prepared=1
      fi
      KINETTA_LOADING_SCREENS="Home,Progress,Nutrition day,Me" KINETTA_LOADING_THEMES="light,dark" NODE_PATH="$browser" node "dev/tests/$1" ;;
    insights_ui.cjs)
      # Draft quick shards do not run the full browser shard's account setup.
      python3 dev/tests/insights_fixture.py
      NODE_PATH="$browser" node "dev/tests/$1" ;;
    account_export_ui.cjs)
      # This suite covers both engines; quick shards otherwise install Chromium only.
      if [[ -n "${PLAYWRIGHT_BROWSERS_PATH:-}" ]]; then "$browser/.bin/playwright" install webkit; else "$browser/.bin/playwright" install --with-deps webkit; fi
      NODE_PATH="$browser" node "dev/tests/$1" ;;
    groups_ui.cjs)
      # Group challenge creation depends on nested sheets, so exercise its phone flow in WebKit too.
      if [[ -n "${PLAYWRIGHT_BROWSERS_PATH:-}" ]]; then "$browser/.bin/playwright" install webkit; else "$browser/.bin/playwright" install --with-deps webkit; fi
      KINETTA_SHOTS="${KINETTA_GROUPS_SHOTS:-}" NODE_PATH="$browser" node "dev/tests/$1"
      UI_BROWSER=webkit KINETTA_GROUP_CHALLENGE_CREATE_ONLY=1 NODE_PATH="$browser" node "dev/tests/$1" ;;
    inline_reactions_ui.cjs) PHASE=after NODE_PATH="$browser" node "dev/tests/$1" ;;
    weight_progress_ui.cjs) PHASE=after NODE_PATH="$browser" node "dev/tests/$1" ;;
    *) NODE_PATH="$browser" node "dev/tests/$1" ;;
  esac
}
for group in $group_order; do
  [[ -n "${selected[$group]:-}" ]] || continue
  if [[ $list_tests == 0 ]]; then
  case "$group" in
    # lazy_route_ui covers Explore and logs in as a fictional user; seed it in Draft quick runs too.
    core) python3 dev/tests/explore_fixture.py ;;
    food) python3 dev/tests/food_memory_fixture.py ;;
    social) python3 dev/tests/inline_reactions_fixture.py ;;
    progress) python3 dev/tests/weight_progress_fixture.py ;;
    admin) python3 dev/tests/admin_features_fixture.py; python3 dev/tests/feature_collection_fixture.py ;;
    welcome) python3 dev/tests/signup_uniqueness_fixture.py ;;
    hints) python3 dev/tests/explore_fixture.py ;;
  esac
  fi
  tests=""
  case "$group" in
    core) tests="navigation_ui.cjs boot_ui.cjs shell_ui.cjs asset_cache_ui.cjs lazy_route_ui.cjs user_safe_errors_ui.cjs kit_answer_ui.cjs kit_goal_actions_ui.cjs kit_stream_ui.cjs kit_chart_ui.cjs kit_followups_voice_ui.cjs" ;;
    assets) tests="asset_cache_ui.cjs" ;;
    food) tests="food_entry_ui.cjs nutrition_ui.cjs nutrition_readout_ui.cjs food_memory_ui.cjs recipes_compact_ui.cjs insights_ui.cjs goals_ui.cjs" ;;
    social) tests="activity_home_ui.cjs test_weekly_recap.cjs activity_detail_ui.cjs edit_activity_ui.cjs media_routes_ui.cjs notification_edit_ui.cjs inline_reactions_ui.cjs inline_reactions_actions.cjs comments_sheet_states_ui.cjs member_limits_ui.cjs friends_ui.cjs groups_ui.cjs contacts_settings_ui.cjs contacts_ui.cjs back_navigation_ui.cjs" ;;
    activity-detail) tests="activity_detail_ui.cjs" ;;
    challenges) tests="activity_home_ui.cjs" ;;
    challenge-share) tests="activity_home_ui.cjs" ;;
    track) tests="activity_upload_ui.cjs track_home_ui.cjs track_review_recovery_ui.cjs top_chips_ui.cjs track_ready_map_ui.cjs interval_voice_ui.cjs map_ui.cjs tracking_ui.cjs edit_activity_ui.cjs map_feedback_ui.cjs" ;;
    lift) tests="lift_compact_ui.cjs lift_ui.cjs lift_lazy_route_ui.cjs" ;;
    plan) tests="plan_ui.cjs plan_readiness_ui.cjs" ;;
    progress) tests="progress_ui.cjs progress_large_text_ui.cjs fitness_ui.cjs heatmap_ui.cjs recaps_ui.cjs weight_progress_ui.cjs weight_progress_actions.cjs weight_progress_journeys.cjs weight_undo_ui.cjs profile_card_ui.cjs" ;;
    profile) tests="notifications_compact_ui.cjs profile_card_ui.cjs me_card_ui.cjs personal_notifications_ui.cjs notification_settings_ui.cjs password_visibility_ui.cjs account_export_ui.cjs" ;;
    admin) tests="admin_features_ui.cjs admin_people_ui.cjs feature_collection_ui.cjs"; if [[ $list_tests == 0 ]]; then node dev/tests/test_admin_logins.js; node dev/tests/test_admin_tools.js; node dev/tests/test_temporary_login.js; fi ;;
    welcome) tests="signup_uniqueness_ui.cjs welcome_polish_ui.cjs" ;;
    hints) tests="explore_hints_ui.cjs" ;;
    cards) tests="profile_card_ui.cjs public_card_ui.cjs" ;;
    standalone) tests="garmin_connect_ui.cjs" ;;
    community) tests="community_ui.cjs" ;;
    *) echo "No changed-screen checks for group $group." >&2; exit 1 ;;
  esac
  for test in $tests; do run_ui "$test"; done
  if [[ "$group" == core ]]; then run_ui loading_audit.cjs; fi
done
for test in "${contract_tests[@]}"; do
  [[ -n "$test" ]] || continue
  echo "Running screen contract: $test"
  run_ui "$test"
done
echo "Native WebView layout remains a Ready-PR iPhone CI check for app/static changes (macOS Simulator)."
