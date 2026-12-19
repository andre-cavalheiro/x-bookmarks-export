#!/usr/bin/env node
import { checkNodeVersion } from '../src/node-version.js';

const problem = checkNodeVersion(process.versions.node);
if (problem) {
	console.error(problem);
	process.exit(2);
}

// Loaded only now, because Rettiwt itself fails to start on an old Node.
const { main } = await import('../src/main.js');
process.exitCode = await main();
