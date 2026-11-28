#!/bin/bash
# Deploy agent adapters across the fleet
# Each agent gets an adapter that runs alongside its OpenClaw instance

set -e

ADAPTER_DIR="/opt/agent-adapter"
GATEWAY_SRC="$1"

if [ -z "$GATEWAY_SRC" ]; then
  GATEWAY_SRC="E:/dev/projects/agent-gateway"
fi

echo "Deploying agent adapters from $GATEWAY_SRC..."

# Function to deploy adapter to a machine
deploy_adapter() {
  local user=$1
  local host=$2
  local agent_name=$3
  local openclaw_port=$4
  local discord_token=$5
  local channel_id=$6

  echo "Deploying adapter for $agent_name to $host..."

  ssh "${user}@${host}" bash << EOF
    # Create adapter directory
    sudo mkdir -p $ADAPTER_DIR

    # Copy adapter service file
    sudo tee $ADAPTER_DIR/adapter.service > /dev/null << 'SERVICE'
[Unit]
Description=Agent Adapter for $agent_name
After=network.target

[Service]
Type=simple
User=$user
WorkingDirectory=$ADAPTER_DIR
ExecStart=/usr/bin/node $ADAPTER_DIR/AgentAdapter.js $openclaw_port $agent_name
Restart=unless-stopped
Environment=DISCORD_TOKEN=$discord_token
Environment=DISCORD_CHANNEL_ID=$channel_id

[Install]
WantedBy=multi-user.target
SERVICE

    # Copy the adapter JS
    # (In real deployment, copy from gateway src)
    sudo systemctl daemon-reload
    sudo systemctl enable "adapter-$agent_name.service"
    sudo systemctl start "adapter-$agent_name.service"
EOF
}

# Deploy adapters — one deploy_adapter call per agent. Fill in for your fleet:
# deploy_adapter "<ssh-user>" "<host>" "<agent-name>" "<openclaw-port>" "$AGENT_TOKEN" ""

echo "Adapter deployment complete"
echo "Note: Uncomment and fill in targets above for actual deployment"
