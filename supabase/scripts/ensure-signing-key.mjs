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

function formatExecError(err) {
  if (!err || typeof err !== 'object') return String(err);
  const status = 'status' in err ? err.status : undefined;
  const stderr = 'stderr' in err ? String(err.stderr ?? '').trim() : '';
  const stdout = 'stdout' in err ? String(err.stdout ?? '').trim() : '';
  const msg = err instanceof Error ? err.message : String(err);
  return [
    msg,
    status !== undefined ? `exit=${status}` : '',
    stderr ? `stderr=${stderr}` : '',
    stdout ? `stdout=${stdout}` : '',
  ]
    .filter(Boolean)
    .join(' | ');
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

  fs.mkdirSync(path.dirname(keyPath), { recursive: true });
  const backupPath = `${keyPath}.bak`;
  const hadExisting = fs.existsSync(keyPath);

  if (hadExisting && rotate) {
    fs.copyFileSync(keyPath, backupPath);
  }
  if (!hadExisting || rotate) {
    fs.writeFileSync(keyPath, '[]\n', 'utf8');
  }

  let raw = '';
  try {
    raw = execSync('supabase gen signing-key --algorithm ES256', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    if (hadExisting && rotate && fs.existsSync(backupPath)) {
      fs.renameSync(backupPath, keyPath);
    }
    throw new Error(formatExecError(err));
  } finally {
    if (fs.existsSync(backupPath)) {
      fs.rmSync(backupPath, { force: true });
    }
  }

  let keys;
  try {
    keys = parseSigningKeysJson(raw);
  } catch {
    if (!hasValidSigningKeyArray(keyPath)) {
      throw new Error('No JSON object or array found in signing-key output');
    }
    keys = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
  }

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