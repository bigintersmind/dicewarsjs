#!/usr/bin/env bash
# Format and lint the file an Edit or Write just changed. The hook gets its
# details as JSON on stdin. Files outside this checkout are left alone.
set -u

file=$(node -p 'JSON.parse(fs.readFileSync(0, "utf8")).tool_input?.file_path ?? ""') || exit 1
root=${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel)}
[[ "$file" == "$root"/* && -f "$file" && ! -L "$file" ]] || exit 0
cd "$root" || exit 1

# Exit 1 shows a failure without blocking the edit. --no-install keeps npx from
# downloading other versions when dependencies are missing.
npx --no-install prettier --write --ignore-unknown "$file" >/dev/null || exit 1
case "$file" in
  *.js | *.jsx | *.mjs) npx --no-install eslint --fix --max-warnings=100 "$file" >&2 || exit 1 ;;
esac
