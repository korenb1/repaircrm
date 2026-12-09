#!/usr/bin/env bash
# Same as install.sh, plus the staging environment (testapp. / db-staging.)
# with its own secrets, its own admin password and the develop -> staging
# auto-deploy timer.
#
#   sudo bash deploy/install-with-staging.sh
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
WITH_STAGING=1 exec bash "$SCRIPT_DIR/install.sh" "$@"
