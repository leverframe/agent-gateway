#!/bin/bash
# OpenClaw Agent Config Backup Script
# Runs hourly via cron, backs up configs from all fleet machines

BACKUP_ROOT="/backup/agent-configs"
TIMESTAMP=$(date +%Y%m%d_%H%M%S)
LOG_FILE="$HOME/agent-backup.log"
RETENTION_DAYS=30

# Fleet machines to backup
declare -A MACHINES=(
    ["userve1"]="100.116.218.123"
    ["userve2"]="100.115.150.19"
    ["uservem3"]="100.115.19.121"
    ["uservem4"]="100.96.24.76"
)

log() {
    echo "[$(date +'%Y-%m-%d %H:%M:%S')] $1" | tee -a "$LOG_FILE"
}

log "=== Starting agent config backup ==="

# Backup each machine
for machine in "${!MACHINES[@]}"; do
    ip="${MACHINES[$machine]}"
    log "Backing up $machine ($ip)..."

    mkdir -p "$BACKUP_ROOT/$machine"

    if [[ "$machine" == "userve2" ]]; then
        # Local machine - copy directly
        for cfg in ~/.openclaw-*; do
            if [[ -d "$cfg" ]]; then
                rsync -av "$cfg/" "$BACKUP_ROOT/$machine/$(basename $cfg)/" 2>&1 | grep -v "^$" >> "$LOG_FILE"
            fi
        done
    else
        # Remote machines - try rsync first, fall back to scp if rsync not available
        for cfg_dir in $(ssh -o StrictHostKeyChecking=no -o ConnectTimeout=10 "newell@${ip}" "ls -d ~/.openclaw-* 2>/dev/null"); do
            cfg_name=$(basename "$cfg_dir")
            target_dir="$BACKUP_ROOT/$machine/$cfg_name"
            mkdir -p "$target_dir"

            # Try rsync first
            if rsync -av -e "ssh -o StrictHostKeyChecking=no -o ConnectTimeout=10" \
                "newell@${ip}:${cfg_dir}/" "$target_dir/" 2>&1 | grep -v "^$" >> "$LOG_FILE"; then
                log "  - rsync: $cfg_name"
            else
                # Fall back to scp -r
                log "  - falling back to scp for $cfg_name"
                scp -r -o StrictHostKeyChecking=no -o ConnectTimeout=10 \
                    "newell@${ip}:${cfg_dir}/*" "$target_dir/" 2>&1 | grep -v "^$" >> "$LOG_FILE"
            fi
        done
    fi

    if [[ $? -eq 0 ]]; then
        log "✓ $machine backup complete"
    else
        log "✗ $machine backup FAILED"
    fi
done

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
