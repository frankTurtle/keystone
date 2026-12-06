#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server.js';

// stdout is the protocol channel in stdio mode: log to stderr only.
const server = createServer();
await server.connect(new StdioServerTransport());
console.error('{{name}} running on stdio');
