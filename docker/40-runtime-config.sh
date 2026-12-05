#!/bin/sh
# Generate runtime/config.js from optional environment variables before nginx
# starts. compose.yaml mounts this file into /docker-entrypoint.d.
#
# Set FLIPOFF_RUNTIME_DIR to override the output directory (used for testing).

flipoff_runtime_dir=${FLIPOFF_RUNTIME_DIR:-/usr/share/nginx/html/runtime}
flipoff_mode_value=$(
  printf '%s' "${FLIPOFF_START_MODE:-}" |
    tr '[:upper:]' '[:lower:]' |
    tr -cd '[:alnum:]'
)
flipoff_wordle_value=$(
  printf '%s' "${FLIPOFF_WORD_OF_THE_DAY_WORDLE:-}" | tr '[:upper:]' '[:lower:]'
)

flipoff_mode_line=""
case "$flipoff_mode_value" in
  "")
    # Unset/empty: let the saved in-app mode decide.
    ;;
  flipboard)
    flipoff_mode_line='  startMode: "flipboard",'
    ;;
  wordoftheday)
    flipoff_mode_line='  startMode: "wordoftheday",'
    ;;
  *)
    echo "runtime-config: ignoring unknown FLIPOFF_START_MODE=${FLIPOFF_START_MODE:-}" >&2
    ;;
esac

flipoff_wordle_line=""
case "$flipoff_wordle_value" in
  "")
    # Unset/empty: let the saved in-app preference decide.
    ;;
  1|true|yes|on)
    flipoff_wordle_line="    wordle: true,"
    ;;
  0|false|no|off)
    flipoff_wordle_line="    wordle: false,"
    ;;
  *)
    echo "runtime-config: ignoring unknown FLIPOFF_WORD_OF_THE_DAY_WORDLE=$flipoff_wordle_value" >&2
    ;;
esac

mkdir -p "$flipoff_runtime_dir"
cat > "$flipoff_runtime_dir/config.js" <<EOF
// Generated at container startup from environment variables.
window.FLIPOFF_CONFIG = {
$flipoff_mode_line
  wordOfTheDay: {
$flipoff_wordle_line
  }
};
EOF
chmod 644 "$flipoff_runtime_dir/config.js"
