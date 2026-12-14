#!/usr/bin/env node

import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const databaseUrl = process.env.DATABASE_URL;

if (!supabaseUrl && !databaseUrl) {
  console.error('❌ Error: Missing VITE_SUPABASE_URL or DATABASE_URL in your .env file.');
  process.exit(1);
}

let projectRef = process.env.SUPABASE_PROJECT_REF;
if (!projectRef && supabaseUrl) {
  try {
    projectRef = new URL(supabaseUrl).hostname.split('.')[0];
  } catch {
    console.error('❌ Error: Unable to parse project ref from URL:', supabaseUrl);
    process.exit(1);
  }
}

const targetFile = path.resolve('supabase/seed.sql');

function wrapSeedFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf-8');
  if (content.includes('tables_to_truncate')) return;

  const truncateBlock = `SET session_replication_role = replica;

-- Clean baseline migration seeds before loading production snapshot
DO $$
DECLARE
  tables_to_truncate text;
BEGIN
  SELECT string_agg(format('%I.%I', schemaname, tablename), ', ')
  INTO tables_to_truncate
  FROM pg_tables
  WHERE schemaname = 'public';

  IF tables_to_truncate IS NOT NULL THEN
    EXECUTE 'TRUNCATE TABLE ' || tables_to_truncate || ' RESTART IDENTITY CASCADE';
  END IF;
END $$;

`;

  const resetFooter = `\nSET session_replication_role = DEFAULT;\n`;
  fs.writeFileSync(filePath, truncateBlock + content + resetFooter, 'utf-8');
}

const sourceFlag = databaseUrl ? `--db-url "${databaseUrl}"` : '--linked';
console.log(
  databaseUrl
    ? '📦 Exporting public data snapshot (read-only) using DATABASE_URL...'
    : `📦 Exporting public data snapshot (read-only) for project: ${projectRef}...`
);

try {
  if (!databaseUrl) {
    try {
      execSync(`supabase link --project-ref "${projectRef}"`, { stdio: 'inherit' });
    } catch {
      // If already linked, continue to dump
    }
  }

  execSync(`supabase db dump ${sourceFlag} --data-only --schema public -f "${targetFile}"`, {
    stdio: 'inherit',
  });
  wrapSeedFile(targetFile);

  console.log(`✅ Snapshot successfully saved to ${targetFile}!`);
  console.log(`💡 Run 'yarn db:clone' to spin up your local Supabase clone with this data.`);
} catch {
  console.error('\n❌ Failed to export database snapshot.');
  if (!databaseUrl) {
    console.error('👉 Make sure you are logged in via `supabase login` and Docker is running.');
    console.error('👉 Tip: You can also set `DATABASE_URL` in your .env to dump directly without CLI linking.');
  }
  process.exit(1);
}