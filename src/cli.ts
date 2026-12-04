#!/usr/bin/env node
// Tiny on purpose: static imports compile before any code runs, so the compile cache must be on before cli-main loads.
(await import('./cli-main.js')).runAsProgram();
