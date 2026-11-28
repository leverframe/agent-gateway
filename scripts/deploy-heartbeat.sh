#!/bin/bash
# Deploy Heartbeat Collector to a remote host
# Usage: ./deploy-heartbeat.sh user@host
#
# Ships the repo's own src/config.js + src/heartbeat/server.js + public/
# dashboard, so the deployed collector stays in sync with the repo. The fleet
# map comes from heartbeat-agents.json (copied from this repo if present;
# otherwise create it on the target — see heartbeat-agents.example.json).

set -e

HOST=${1:?Usage: ./deploy-heartbeat.sh user@host}
SERVICE_NAME="heartbeat-collector"
DEST="/opt/heartbeat-collector"

echo "Deploying heartbeat collector to $HOST..."

# Stage the files the collector needs, preserving repo layout
# (server.js imports ../config.js and serves ../../public).
STAGE=$(mktemp -d)
mkdir -p "$STAGE/src/heartbeat"
cp src/config.js "$STAGE/src/config.js"
cp src/heartbeat/server.js "$STAGE/src/heartbeat/server.js"
cp -r public "$STAGE/public"
tar -czf "$STAGE/bundle.tgz" -C "$STAGE" src public
scp -q "$STAGE/bundle.tgz" "$HOST:/tmp/heartbeat-bundle.tgz"
[ -f heartbeat-agents.json ] && scp -q heartbeat-agents.json "$HOST:/tmp/heartbeat-agents.json"

ssh "$HOST" bash << ENDSSH
set -e
sudo mkdir -p $DEST
sudo chown \$(id -un):\$(id -gn) $DEST
cd $DEST
[ -f /tmp/heartbeat-agents.json ] && mv /tmp/heartbeat-agents.json $DEST/heartbeat-agents.json
tar -xzf /tmp/heartbeat-bundle.tgz -C $DEST
rm /tmp/heartbeat-bundle.tgz

cat > $DEST/package.json << 'EOF'
{
  "name": "heartbeat-collector",
  "version": "1.0.0",
  "type": "module",
  "dependencies": {
    "node-cron": "^3.0.3",
    "express": "^4.18.2"
  }
}
EOF

cd $DEST
npm install --omit=dev
touch .env

# systemd unit. EnvironmentFile wires WEBHOOK_URL / HEARTBEAT_PORT from .env.
sudo tee /etc/systemd/system/$SERVICE_NAME.service > /dev/null << EOF
[Unit]
Description=Agent Fleet Heartbeat Collector
After=network.target

[Service]
Type=simple
User=\$USER
WorkingDirectory=$DEST
EnvironmentFile=-$DEST/.env
ExecStart=/usr/bin/node src/heartbeat/server.js
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable $SERVICE_NAME
sudo systemctl restart $SERVICE_NAME
sudo systemctl status $SERVICE_NAME --no-pager || true
ENDSSH

rm -rf "$STAGE"
echo "Deployed! Dashboard: http://$(echo $HOST | cut -d@ -f2):3001"
echo "Add Discord webhook: ssh $HOST 'echo WEBHOOK_URL=https://... >> $DEST/.env && sudo systemctl restart $SERVICE_NAME'"
