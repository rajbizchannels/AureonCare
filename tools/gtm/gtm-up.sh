#!/usr/bin/env bash
# Start the whole GTM stack in WSL, one tmux session per service.
# Order: Listmonk, Twenty API, Twenty worker, Twenty UI, Cal.com, n8n.
# Usage: bash ~/gtm/gtm-up.sh [start|stop|status]   (default: start)
# Paths assume the layout in docs/gtm/REBUILD_RUNBOOK.md (~/gtm/...).
set -u
GTM="${GTM_DIR:-$HOME/gtm}"
ACTION="${1:-start}"
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh" >/dev/null

# name | port | node version | working dir | command
SERVICES=(
  "listmonk|9000|default|$GTM/listmonk|./listmonk"
  "twenty-api|3000|26.5.1|$GTM/twenty/packages/twenty-server|yarn start:prod"
  "twenty-worker|-|26.5.1|$GTM/twenty/packages/twenty-server|yarn worker:prod"
  "twenty-ui|3001|26.5.1|$GTM/twenty|NX_NO_CLOUD=true npx nx start twenty-front"
  "calcom|3002|24|$GTM/cal.com|yarn workspace @calcom/web exec next start -p 3002"
  "n8n|5678|24|$GTM/n8n|./node_modules/.bin/n8n start"
)

need() { command -v "$1" >/dev/null || { echo "missing: $1"; exit 1; }; }
need tmux

# Databases first: Listmonk and Twenty need PostgreSQL (5432), Twenty needs Redis (6379).
ensure_service() {
  local svc="$1" port="$2"
  if port_busy "$port"; then echo "[$svc] already listening on $port"; return; fi
  sudo service "$svc" start >/dev/null 2>&1 || { echo "[$svc] could not start (is it installed? sudo apt install $svc)"; return; }
  sleep 2
  port_busy "$port" && echo "[$svc] started" || echo "[$svc] started but port $port still closed"
}

port_busy() { [ "$1" = "-" ] && return 1; (exec 3<>/dev/tcp/127.0.0.1/"$1") 2>/dev/null; }

start_one() {
  IFS='|' read -r name port ver dir cmd <<<"$1"
  if tmux has-session -t "$name" 2>/dev/null; then echo "[$name] already running"; return; fi
  if [ "$port" != "-" ] && port_busy "$port"; then echo "[$name] port $port already in use, skipping"; return; fi
  [ -d "$dir" ] || { echo "[$name] folder not found: $dir"; return; }
  local use=""
  [ "$ver" != "default" ] && use=". \"$NVM_DIR/nvm.sh\" && nvm use $ver >/dev/null && "
  tmux new-session -d -s "$name" "cd '$dir' && ${use}${cmd}; echo '[$name] exited. Press Enter to close.'; read"
  echo "[$name] started (tmux session '$name')"
}

stop_one() {
  IFS='|' read -r name _ <<<"$1"
  if tmux has-session -t "$name" 2>/dev/null; then tmux kill-session -t "$name" && echo "[$name] stopped"; fi
}

status_one() {
  IFS='|' read -r name port _ <<<"$1"
  local t="down"; tmux has-session -t "$name" 2>/dev/null && t="tmux up"
  local p="-"; [ "$port" != "-" ] && { port_busy "$port" && p="listening" || p="closed"; }
  printf '%-14s %-8s port %-5s %s\n' "$name" "$t" "$port" "$p"
}

case "$ACTION" in
  start)  ensure_service postgresql 5432; ensure_service redis-server 6379
          for s in "${SERVICES[@]}"; do start_one "$s"; sleep 3; done
          echo; echo "Give Twenty and n8n about a minute, then run: bash $0 status" ;;
  stop)   for ((i=${#SERVICES[@]}-1; i>=0; i--)); do stop_one "${SERVICES[$i]}"; done ;;
  status) for s in "${SERVICES[@]}"; do status_one "$s"; done ;;
  *) echo "Usage: $0 [start|stop|status]"; exit 1 ;;
esac
