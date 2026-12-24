/**
 * Node ESM bridge to the single-source-of-truth workbench/x_text.js
 * Guarantees 100% identical X weighted length & URL boundary extraction in backend & frontend.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_PATH = path.resolve(__dirname, '..', '..', 'workbench', 'x_text.js');
const sandbox = { globalThis: {}, Intl };
sandbox.globalThis = sandbox;
vm.runInNewContext(fs.readFileSync(SRC_PATH, 'utf8'), sandbox, { filename: SRC_PATH });

export const { extractUrls, splitLinksToReply, xWeightedLength } = sandbox.XText;
