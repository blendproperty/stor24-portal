#!/usr/bin/env bash
set -euo pipefail
umask 077
cd /opt/stor24-crm

[[ ${EUID} -eq 0 ]] || { echo 'Run this command with sudo.' >&2; exit 1; }
[[ -f .env && ! -L .env ]] || { echo 'Expected the production .env file.' >&2; exit 1; }
exec 9>/run/lock/stor24-midpoint-email-photo.lock
flock -n 9 || { echo 'A Midpoint policy update is already running.' >&2; exit 1; }

tag="stor24-crm:$(git rev-parse --short HEAD)"
compose=(docker compose --env-file .env -f compose.prod.yml)
container=$("${compose[@]}" ps -q app)
[[ -n "$container" && "$(docker inspect --format '{{.Config.Image}}' "$container")" == "$tag" ]] ||
  { echo 'The running application does not match the deployed checkout.' >&2; exit 1; }
[[ "$(docker inspect --format '{{.State.Health.Status}}' "$container")" == healthy ]] ||
  { echo 'The current application is not healthy.' >&2; exit 1; }

# Select the exact approved store. The policy has no organisation-wide fallback.
read -r organisation facility extra <<< "$(docker exec stor24-crm-postgres-1 psql -U stor24 -d stor24_crm -At -F ' ' -v ON_ERROR_STOP=1 -c \
  "SELECT o.id, f.id FROM \"Organisation\" o JOIN \"Facility\" f ON f.\"organisationId\" = o.id
   JOIN \"FacialPhotoControl\" c ON c.\"organisationId\" = o.id
   WHERE o.slug = 'stor24' AND f.name = 'Store 1 - Midpoint' AND c.enabled
     AND EXISTS (SELECT 1 FROM \"FacialPhotoMaintenance\" m WHERE m.id = 'expiry' AND m.\"completedAt\" > now() - interval '90 minutes')
   LIMIT 2" | paste -sd ' ' -)"
[[ "${organisation:-}" =~ ^[a-z0-9]+$ && "${facility:-}" =~ ^[a-z0-9]+$ && -z "${extra:-}" ]] ||
  { echo 'Midpoint was not unique, photo collection is paused, or the expiry worker is stale. Nothing changed.' >&2; exit 1; }
docker exec "$container" node -e 'process.exit(process.env.INTEGRATION_CONFIG_ENCRYPTION_KEY?.trim().length >= 32 ? 0 : 1)' ||
  { echo 'Photo encryption is unavailable. Nothing changed.' >&2; exit 1; }

# The existing non-payment policy would remove a bundled access level that includes exit.
# Refuse cutover if that policy is active at Midpoint.
arrears=$(docker exec stor24-crm-postgres-1 psql -U stor24 -d stor24_crm -At -v ON_ERROR_STOP=1 -c \
  "SELECT count(*) FROM \"ConfigurationProfile\" WHERE \"organisationId\" = '$organisation'
   AND \"facilityId\" = '$facility' AND domain = 'HIKCENTRAL_FACE_LOCK_POLICY' AND status = 'APPROVED'")
[[ "$arrears" == 0 ]] ||
  { echo 'The existing bundled non-payment lock policy is active or could not be checked. Nothing changed.' >&2; exit 1; }

setting=HIKCENTRAL_EMAIL_PHOTO_POLICIES_JSON
policy=$(python3 - "$organisation" "$facility" <<'PY'
import json, sys
from pathlib import Path
record = json.loads(Path("docs/midpoint-email-photo-policy.json").read_text(encoding="utf-8"))
if record.get("enabled") is not True or record.get("retentionHours") != 72:
    raise SystemExit("Unexpected Midpoint policy")
print(json.dumps({sys.argv[1]: {sys.argv[2]: record}}, ensure_ascii=False, separators=(",", ":")))
PY
)
line="$setting=$policy"
existing=$(grep -E "^$setting=" .env || true)
if [[ -n "$existing" && "$existing" != "$line" ]]; then
  echo 'A different email photo policy already exists. Nothing changed.' >&2
  exit 1
fi
if [[ "$existing" == "$line" ]] && docker exec "$container" node -e 'process.exit(process.env.HIKCENTRAL_EMAIL_PHOTO_POLICIES_JSON === process.argv[1] ? 0 : 1)' "$policy"; then
  echo 'The approved Midpoint email photo policy is already active.'
  exit 0
fi

tmp=$(mktemp .env.midpoint-email-photo.XXXXXX)
old=$(mktemp .env.midpoint-email-photo.previous.XXXXXX)
trap 'rm -f -- "$tmp" "$old"' EXIT
cp -p .env "$old"
cp -p .env "$tmp"
if [[ -z "$existing" ]]; then printf '\n%s\n' "$line" >> "$tmp"; fi
mv "$tmp" .env

restart() { IMAGE_TAG="${tag#stor24-crm:}" "${compose[@]}" up -d --no-deps --no-build app; }
if restart; then
  for ((attempt=0; attempt<40; attempt++)); do
    current=$("${compose[@]}" ps -q app) || break
    if [[ -n "$current" && "$(docker inspect --format '{{.State.Health.Status}}' "$current")" == healthy ]] &&
        docker exec "$current" node -e 'process.exit(process.env.HIKCENTRAL_EMAIL_PHOTO_POLICIES_JSON === process.argv[1] ? 0 : 1)' "$policy" &&
        curl --fail --silent --output /dev/null http://127.0.0.1:3014/api/health; then
      echo 'Midpoint email photo links enabled with 72-hour review retention. Portal healthy.'
      exit 0
    fi
    sleep 2
  done
fi

mv "$old" .env
if ! restart; then
  echo 'Activation failed and the previous settings were restored. The application restart also failed.' >&2
  exit 1
fi
echo 'Activation failed. Previous settings restored and application restarted.' >&2
exit 1
