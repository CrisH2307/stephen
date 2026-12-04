#!/usr/bin/env node
// Tiny on purpose: static imports compile before any code runs, so the compile cache must be on before cli-main loads.
import module from 'node:module';

// Node 22.1 and later; on Node 20 the call is missing and the CLI starts without the cache.
module.enableCompileCache?.();
(await import('./cli-main.js')).runAsProgram();
