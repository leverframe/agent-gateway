#!/usr/bin/env node

import 'dotenv/config';
/**
 * Agent Gateway - Main Entry Point
 *
 * Routes messages from platforms (Discord, Slack, etc.) to AI agents
 * All running behind Tailscale for private network security
 */

import Gateway from './gateway/Gateway.js';
import config from './config.js';

const gateway = new Gateway(config);

// Graceful shutdown
process.on('SIGINT', async () => {
  console.log('SIGINT received, shutting down gracefully...');
  await gateway.shutdown();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  console.log('SIGTERM received, shutting down gracefully...');
  await gateway.shutdown();
  process.exit(0);
});

// Start the gateway
await gateway.start();
console.log('Gateway started, listening for events...');
