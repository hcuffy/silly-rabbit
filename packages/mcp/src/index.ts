#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createEphemeralServerFromEnvironment } from "./server.js";

const server = createEphemeralServerFromEnvironment();
const transport = new StdioServerTransport();
await server.connect(transport);
