#!/usr/bin/env node

import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';

const SIGNING_KEY_PATH = path.resolve('supabase/signing_keys.json');

function hasValidSigningKeyArray(filePath) {
  if (!fs.existsSync(filePath)) return false;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) && parsed.length > 0;
  } catch {
    return false;
  }
}

function parseSigningKeysJson(rawOutput) {
  const start = rawOutput.search(/[\[{]/);
  if (start === -1) {
    throw new Error('No JSON object or array found in signing-key output');
  }
  const parsed = JSON.parse(rawOutput.slice(start).trim());
  const keys = Array.isArray(parsed) ? parsed : [parsed];
  if (keys.length === 0) {
    throw new Error('Signing key output contained no keys');
  }
  return keys;
}

/**
 * Ensures supabase/signing_keys.json exists as a valid non-empty JSON array of ES256 JWKs.
 * Returns true if a new key was written, false if an existing valid key was reused.
 */
export function ensureSigningKey({ rotate = false, keyPath = SIGNING_KEY_PATH } = {}) {
  if (!rotate && hasValidSigningKeyArray(keyPath)) {
    return false;
  }

  console.log(
    rotate
      ? '🔑 Rotating local signing key...'
      : '🔑 Generating local signing key...'
  );

  /**
   * Generate local JWKS signing key using P-256 algorithm
   * due to balancing fast and comparable security relative to RSA-2048
   * Docs: https://supabase.com/docs/guides/auth/signing-keys#choosing-the-right-signing-algorithm
   */
  const raw = execSync('supabase gen signing-key --algorithm ES256', {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const keys = parseSigningKeysJson(raw);

  fs.mkdirSync(path.dirname(keyPath), { recursive: true });
  const tmpPath = `${keyPath}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(keys, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, keyPath);

  console.log(`✅ Wrote ${keys.length} signing key(s) to ${path.relative(process.cwd(), keyPath)}`);
  return true;
}

// Allow standalone CLI execution: node supabase/scripts/ensure-signing-key.mjs [--rotate]
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rotate = process.argv.includes('--rotate') || process.argv.includes('--rotate-signing-key');
  try {
    ensureSigningKey({ rotate });
  } catch (err) {
    console.error('\n❌ Failed to generate local ES256 signing key.');
    console.error(err instanceof Error ? err.message : String(err));
    console.error(
      '👉 Run `supabase gen signing-key --algorithm ES256` and save as a JSON array to `supabase/signing_keys.json`.'
    );
    process.exit(1);
  }
}