#!/usr/bin/env node
import { main } from '../src/cli.js';

// a reader that has enough, such as head, closes the pipe: the command still ends its work, with its own exit code
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', (e) => {
    if (e.code !== 'EPIPE') throw e;
  });
}

process.exitCode = await main(process.argv.slice(2));
