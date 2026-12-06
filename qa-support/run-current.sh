#!/usr/bin/env bash
set -euo pipefail
qa_dir="$(cd "$(dirname "$0")" && pwd)"
source_dir="${MT_APP_ROOT:-$(git -C "$qa_dir" rev-parse --show-toplevel)}"
cd "$source_dir"
export MT_APP_ROOT="$PWD" PYTHONDONTWRITEBYTECODE=1
python_bin="${PYTHON:-python3}"

# The browser checks depend on Playwright's fake clock; other versions fail in confusing ways.
want="$(sed -n 's/^playwright==//p' "$qa_dir/requirements.txt" | tr -d '\r')"
have="$("$python_bin" -c 'import importlib.metadata as m; print(m.version("playwright"))' 2>/dev/null | tr -d '\r' || true)"
if [[ "$have" != "$want" ]]; then
  echo "Playwright $want is required, found ${have:-none}. Run: \"$python_bin\" -m pip install -r \"$qa_dir/requirements.txt\"" >&2
  exit 2
fi

# Playwright 1.62 bundles Chromium 151 (headless shell build 1234), which never sends the `online` event to a page
# the service worker served while the context was offline, so the offline-queue checks cannot reconnect.
# Run the browser checks on Chromium 153 (build 1243, installed by Playwright 1.63.0) unless CHROMIUM_EXECUTABLE is set.
chromium_build=1243
if [[ -z "${CHROMIUM_EXECUTABLE:-}" ]]; then
  case "$(uname -s)" in
    Darwin) browsers_dir="$HOME/Library/Caches/ms-playwright" ;;
    MINGW*|MSYS*|CYGWIN*) browsers_dir="${LOCALAPPDATA:-$HOME/AppData/Local}/ms-playwright" ;;
    *) browsers_dir="${XDG_CACHE_HOME:-$HOME/.cache}/ms-playwright" ;;
  esac
  browsers_dir="${PLAYWRIGHT_BROWSERS_PATH:-$browsers_dir}"
  for candidate in "$browsers_dir/chromium_headless_shell-$chromium_build"/chrome-headless-shell-*/chrome-headless-shell{.exe,}; do
    if [[ -x "$candidate" ]]; then CHROMIUM_EXECUTABLE="$candidate"; break; fi
  done
  if [[ -z "${CHROMIUM_EXECUTABLE:-}" ]]; then
    echo "Chromium headless shell build $chromium_build was not found in $browsers_dir. Run: npx -y playwright@1.63.0 install chromium-headless-shell (or set CHROMIUM_EXECUTABLE)" >&2
    exit 2
  fi
  export CHROMIUM_EXECUTABLE
fi
echo "Browser checks use $CHROMIUM_EXECUTABLE"

node scripts/build-visitor.mjs

for script in accounts invites positions ui sw_check preview-safety field_fleet field_fleet_ui; do
  "$python_bin" "$qa_dir/accounts/$script.py"
done
node "$qa_dir/accounts/d1-adapter.mjs"
for script in auth auth-whatsapp auth-invites auth-gaps auth-recovery identity-switch account-sqlite-smoke crew-invite-sql receipt-cas practice-custody field-custody field-shift-edit field-media visitor-origin backup; do
  node "$qa_dir/component/$script.mjs"
done
for script in invite-ui-smoke mobile-guide-tests; do
  node "$qa_dir/component/$script.cjs"
done
for script in account-position-ui account-ui account-recovery-ui account-recovery-e2e field-media-ui reimbursement-payee-ui field-offline field-custody-ui field-custody-pilot; do
  "$python_bin" "$qa_dir/component/$script.py"
done

node docs/validation/field-status-delivery.mjs
"$python_bin" docs/validation/field-status-two-profiles.py
"$python_bin" docs/validation/community-backup.py
"$python_bin" docs/validation/drive-backup-digest.py
"$python_bin" docs/validation/drive-backup.py
outreach_args=(--browser)
if [[ -n "${CHROMIUM_EXECUTABLE:-}" ]]; then
  outreach_args+=(--chromium "$CHROMIUM_EXECUTABLE")
fi
"$python_bin" docs/validation/outreach.py "$source_dir" "${outreach_args[@]}"
"$python_bin" ops/waha/test_relay.py
"$python_bin" docs/validation/field-waha-e2e.py
