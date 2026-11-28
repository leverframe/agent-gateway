#!/bin/bash
# OpenClaw Agent Config Backup Script
# Runs hourly via cron, backs up agent configs from configured machines.
# Machines are supplied by the operator via env — nothing is baked in:
#   BACKUP_LOCAL="athena"                     # names backed up from THIS machine (~/.openclaw-*)
#   BACKUP_REMOTE="athena=newell@10.0.0.5 bcharles=newell@10.0.0.6"   # name=user@host pairs

BACKUP_ROOT="/backup/agent-configs"
TIMESTAMP=$(date +%Y%m%d_%H%M%S)
LOG_FILE="$HOME/agent-backup.log"
RETENTION_DAYS=30

BACKUP_LOCAL=${BACKUP_LOCAL:-}
BACKUP_REMOTE=${BACKUP_REMOTE:-}

log() {
    echo "[$(date +'%Y-%m-%d %H:%M:%S')] $1" | tee -a "$LOG_FILE"
}

log "=== Starting agent config backup ==="

# Local machines - copy directly from this machine
for machine in $BACKUP_LOCAL; do
    log "Backing up $machine (local)..."
    mkdir -p "$BACKUP_ROOT/$machine"

    for cfg in ~/.openclaw-*; do
        if [[ -d "$cfg" ]]; then
            rsync -av "$cfg/" "$BACKUP_ROOT/$machine/$(basename $cfg)/" 2>&1 | grep -v "^$" >> "$LOG_FILE"
        fi
    done
done

# Remote machines - try rsync first, fall back to scp if rsync not available
for entry in $BACKUP_REMOTE; do
    machine="${entry%%=*}"
    target="${entry#*=}"
    log "Backing up $machine ($target)..."
    mkdir -p "$BACKUP_ROOT/$machine"

    for cfg_dir in $(ssh -o StrictHostKeyChecking=no -o ConnectTimeout=10 "$target" "ls -d ~/.openclaw-* 2>/dev/null"); do
        cfg_name=$(basename "$cfg_dir")
        target_dir="$BACKUP_ROOT/$machine/$cfg_name"
        mkdir -p "$target_dir"

        if rsync -av -e "ssh -o StrictHostKeyChecking=no -o ConnectTimeout=10" \
            "${target}:${cfg_dir}/" "$target_dir/" 2>&1 | grep -v "^$" >> "$LOG_FILE"; then
            log "  - rsync: $cfg_name"
        else
            log "  - falling back to scp for $cfg_name"
            scp -r -o StrictHostKeyChecking=no -o ConnectTimeout=10 \
                "${target}:${cfg_dir}/*" "$target_dir/" 2>&1 | grep -v "^$" >> "$LOG_FILE"
        fi
    done
done

if [[ -z "$BACKUP_LOCAL$BACKUP_REMOTE" ]]; then
    log "No machines configured (set BACKUP_LOCAL / BACKUP_REMOTE) — nothing to do"
fi

# Create compressed archive of this run
ARCHIVE_DIR="$HOME/agent-backup-archive"
mkdir -p "$ARCHIVE_DIR"
ARCHIVE_NAME="$ARCHIVE_DIR/agent-configs_${TIMESTAMP}.tar.gz"
tar -czf "$ARCHIVE_NAME" -C "$BACKUP_ROOT" . 2>/dev/null
log "Created archive: $ARCHIVE_NAME"

# Cleanup old archives (keep last 30 days)
find "$ARCHIVE_DIR" -name "agent-configs_*.tar.gz" -mtime +$RETENTION_DAYS -delete 2>/dev/null
log "Cleaned up archives older than $RETENTION_DAYS days"

# Show summary
TOTAL_SIZE=$(du -sh "$BACKUP_ROOT" | cut -f1)
log "=== Backup complete. Total size: $TOTAL_SIZE ==="
