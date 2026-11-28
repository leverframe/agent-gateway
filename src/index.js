#!/usr/bin/env node

import 'dotenv/config';
/**
 * Agent Gateway - Main Entry Point
 *
 * Routes messages from platforms (Discord, Slack, etc.) to AI agents
 * Network placement (VPN, LAN, localhost) is the operator's choice —
 * everything talks plain HTTP.
 */

import Gateway from './gateway/Gateway.js';
import config from './config.js';

const gateway = new Gateway(config);

// Graceful shutdown: drains in-flight messages before exiting. A second
// signal force-exits, so a stuck drain can never wedge a restart.
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) {
    console.log(`${signal} repeated, forcing exit`);
    process.exit(1);
  }
  shuttingDown = true;
  console.log(`${signal} received, shutting down gracefully...`);
  await gateway.shutdown();
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

// Start the gateway
await gateway.start();
console.log('Gateway started, listening for events...');
