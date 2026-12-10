// Use with: node --import ./scripts/test-support/register.mjs --test <file>
import * as nodeModule from 'node:module';
import { resolve, load } from './ts-loader-hooks.mjs';

if (typeof nodeModule.registerHooks === 'function') {
  // Node >= 22.15 / 23.5: synchronous in-thread hooks
  nodeModule.registerHooks({ resolve, load });
} else {
  // Older Node: off-thread hooks (same functions; sync return values are accepted)
  nodeModule.register('./ts-loader-hooks.mjs', import.meta.url);
}
