require('dotenv').config();
const { Pool } = require('pg');

/**
 * Archive Database Connection Pool
 *
 * This separate database is used to store archived data from the main database.
 * It provides long-term storage and allows browsing archived data without
 * affecting the main production database.
 *
 * Configuration:
 * - Uses ARCHIVE_DB_* environment variables
 * - Falls back to main DB with "_archive" suffix if not configured
 * - Same structure as main database
 */

/**
 * The archive is OPT-IN. It used to fall back to the main database's host settings (AC_DB_H) with an
 * "_archive" database name. In production the main connection is the Supabase pooler (AC_PG_URI), while
 * AC_DB_H holds the direct host db.<ref>.supabase.co — which is IPv6-only and unreachable from Vercel —
 * and Supabase has no "<name>_archive" database, so every cold start logged
 * "Archive database connection failed: getaddrinfo ENOTFOUND db.<ref>.supabase.co".
 *
 * Configure it with either:
 *   AC_ARCH_URI                       a full connection string (use the Supabase *pooler* host), or
 *   AC_ARCH_H / AC_ARCH_P / AC_ARCH_N / AC_ARCH_U / AC_ARCH_W (+ AC_ARCH_S=true for SSL).
 * Without either, archiving is switched off quietly: the archive screens say it is not set up and the
 * scheduler does nothing.
 */
const ARCHIVE_URI = process.env.AC_ARCH_URI || '';
const ARCHIVE_HOST = process.env.AC_ARCH_H || '';
const archiveConfigured = Boolean(ARCHIVE_URI || ARCHIVE_HOST);
const DIRECT_SUPABASE = /(^|@|\/\/)db\.[a-z0-9]+\.supabase\.co/i;

class ArchiveNotConfiguredError extends Error {
  constructor() {
    super('Archive storage is not set up on this server (set AC_ARCH_URI to a database connection string).');
    this.code = 'ARCHIVE_NOT_CONFIGURED';
    this.statusCode = 503;
  }
}

// A stand-in with the Pool interface, so callers fail with one clear error instead of a DNS error.
const disabledPool = {
  options: { database: null, host: null },
  query: (...args) => {
    const cb = typeof args[args.length - 1] === 'function' ? args[args.length - 1] : null;
    const e = new ArchiveNotConfiguredError();
    if (cb) { cb(e); return undefined; }
    return Promise.reject(e);
  },
  connect: () => Promise.reject(new ArchiveNotConfiguredError()),
  on: () => {},
  end: () => Promise.resolve(),
};

const archivePool = !archiveConfigured ? disabledPool : new Pool(ARCHIVE_URI
  ? { connectionString: ARCHIVE_URI, ssl: { rejectUnauthorized: false }, max: 5, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000 }
  : {
      host: ARCHIVE_HOST,
      port: parseInt(process.env.AC_ARCH_P, 10) || 5432,
      database: process.env.AC_ARCH_N || 'postgres',
      user: process.env.AC_ARCH_U,
      password: process.env.AC_ARCH_W,
      ssl: process.env.AC_ARCH_S === 'true' ? { rejectUnauthorized: false } : false,
      max: 5,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
      options: '-c search_path=public',
    });

if (archiveConfigured) {
  archivePool.on('error', (err) => {
    console.error('Unexpected error on idle archive database client', err.message);
  });
  if (DIRECT_SUPABASE.test(ARCHIVE_URI || ARCHIVE_HOST)) {
    console.warn('⚠️  The archive database points at a direct Supabase host (db.<ref>.supabase.co), which is IPv6-only and '
      + 'not reachable from most serverless hosts. Use the Supabase connection pooler host in AC_ARCH_URI instead.');
  }
  // Checked on first use rather than on every cold start; extensions are best-effort.
  archivePool.query('SELECT 1').then(async () => {
    try {
      await archivePool.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp";');
      await archivePool.query('CREATE EXTENSION IF NOT EXISTS "pgcrypto";');
    } catch (extErr) { /* not every role may create extensions; the archive works without */ }
  }).catch((err) => {
    console.error('⚠️  Archive database connection failed:', err.message);
  });
}

/**
 * Ensure required PostgreSQL extensions are enabled in archive database
 */
async function ensureExtensions() {
  try {
    await archivePool.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp";');
    await archivePool.query('CREATE EXTENSION IF NOT EXISTS "pgcrypto";');
    return true;
  } catch (error) {
    console.error('⚠️  Could not enable extensions:', error.message);
    return false;
  }
}

/**
 * Copy table structure from main database to archive database
 * @param {Pool} mainPool - Main database pool
 * @param {string} tableName - Name of table to copy structure
 */
async function ensureTableStructure(mainPool, tableName) {
  const client = await archivePool.connect();
  try {
    // Ensure required extensions are enabled
    await ensureExtensions();

    // Check if table exists in main database first
    const mainClient = await mainPool.connect();
    try {
      const mainCheckQuery = `
        SELECT EXISTS (
          SELECT FROM information_schema.tables
          WHERE table_schema = 'public'
          AND table_name = $1
        );
      `;
      const mainCheckResult = await mainClient.query(mainCheckQuery, [tableName]);

      if (!mainCheckResult.rows[0].exists) {
        console.log(`⚠️  Table ${tableName} does not exist in main database - skipping`);
        return false;
      }

      // Check if table exists in archive database
      const checkQuery = `
        SELECT EXISTS (
          SELECT FROM information_schema.tables
          WHERE table_schema = 'public'
          AND table_name = $1
        );
      `;
      const checkResult = await client.query(checkQuery, [tableName]);

      if (!checkResult.rows[0].exists) {
        console.log(`[Archive DB] Creating table ${tableName} in archive database...`);

        // Get detailed column information including defaults and data types
        const columnsQuery = `
          SELECT
            column_name,
            CASE
              WHEN data_type = 'ARRAY' THEN
                CASE
                  WHEN udt_name LIKE '\\_%' THEN UPPER(SUBSTRING(udt_name FROM 2)) || '[]'
                  ELSE udt_name || '[]'
                END
              WHEN data_type = 'character varying' THEN 'VARCHAR(' || COALESCE(character_maximum_length::text, '255') || ')'
              WHEN data_type = 'character' THEN 'CHAR(' || character_maximum_length || ')'
              WHEN data_type = 'numeric' THEN 'NUMERIC' ||
                CASE WHEN numeric_precision IS NOT NULL
                THEN '(' || numeric_precision || ',' || numeric_scale || ')'
                ELSE '' END
              WHEN data_type = 'USER-DEFINED' THEN udt_name
              ELSE UPPER(data_type)
            END as full_type,
            is_nullable,
            column_default,
            data_type
          FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = $1
          ORDER BY ordinal_position;
        `;

        const columnsResult = await mainClient.query(columnsQuery, [tableName]);

        if (columnsResult.rows.length === 0) {
          console.log(`⚠️  No columns found for table ${tableName}`);
          return false;
        }

        // Build CREATE TABLE statement with columns
        const columnDefs = columnsResult.rows.map(col => {
          // Check if this is a SERIAL column (INTEGER with nextval default)
          const isSerial = col.data_type === 'integer' &&
                          col.column_default &&
                          col.column_default.includes('nextval');

          const isBigSerial = col.data_type === 'bigint' &&
                             col.column_default &&
                             col.column_default.includes('nextval');

          // Use SERIAL type for auto-increment columns
          let type = col.full_type;
          let defaultValue = col.column_default;

          if (isSerial) {
            type = 'SERIAL';
            defaultValue = null; // SERIAL includes auto-increment, no need for DEFAULT
          } else if (isBigSerial) {
            type = 'BIGSERIAL';
            defaultValue = null;
          } else if (defaultValue) {
            // Filter out custom function calls that don't exist in archive DB
            // Keep: uuid_generate_v4(), gen_random_uuid(), CURRENT_TIMESTAMP, literals
            // Remove: generate_denial_number(), generate_posting_number(), etc.
            const hasCustomFunction = defaultValue.match(/generate_\w+\(\)|set_\w+\(\)/i) &&
                                     !defaultValue.includes('uuid_generate') &&
                                     !defaultValue.includes('gen_random_uuid');

            if (hasCustomFunction) {
              console.log(`[Archive DB] Skipping custom function DEFAULT for ${col.column_name}: ${defaultValue}`);
              defaultValue = null;
            }
          }

          let def = `${col.column_name} ${type}`;

          if (col.is_nullable === 'NO') {
            def += ' NOT NULL';
          }

          if (defaultValue) {
            def += ` DEFAULT ${defaultValue}`;
          }

          return def;
        }).join(',\n  ');

        // Get primary key constraint
        const pkQuery = `
          SELECT string_agg(a.attname, ', ' ORDER BY array_position(conkey, a.attnum)) as pk_columns
          FROM pg_constraint c
          JOIN pg_class t ON t.oid = c.conrelid
          JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(c.conkey)
          WHERE t.relname = $1
            AND c.contype = 'p'
          GROUP BY c.conname;
        `;

        const pkResult = await mainClient.query(pkQuery, [tableName]);
        let pkConstraint = '';
        if (pkResult.rows.length > 0) {
          pkConstraint = `,\n  PRIMARY KEY (${pkResult.rows[0].pk_columns})`;
        }

        // Get unique constraints (excluding primary key)
        const uniqueQuery = `
          SELECT c.conname, string_agg(a.attname, ', ' ORDER BY array_position(conkey, a.attnum)) as unique_columns
          FROM pg_constraint c
          JOIN pg_class t ON t.oid = c.conrelid
          JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(c.conkey)
          WHERE t.relname = $1
            AND c.contype = 'u'
          GROUP BY c.conname;
        `;

        const uniqueResult = await mainClient.query(uniqueQuery, [tableName]);
        let uniqueConstraints = '';
        if (uniqueResult.rows.length > 0) {
          uniqueConstraints = uniqueResult.rows.map(row =>
            `,\n  UNIQUE (${row.unique_columns})`
          ).join('');
        }

        // Create table with all constraints
        const createStatement = `CREATE TABLE ${tableName} (\n  ${columnDefs}${pkConstraint}${uniqueConstraints}\n);`;

        await client.query(createStatement);
        console.log(`[Archive DB] ✓ Created table ${tableName} with constraints`);

        // Create indexes (excluding primary key and unique constraint indexes)
        const indexQuery = `
          SELECT
            i.relname as index_name,
            string_agg(a.attname, ', ' ORDER BY array_position(ix.indkey, a.attnum)) as columns,
            ix.indisunique
          FROM pg_index ix
          JOIN pg_class t ON t.oid = ix.indrelid
          JOIN pg_class i ON i.oid = ix.indexrelid
          JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(ix.indkey)
          WHERE t.relname = $1
            AND NOT ix.indisprimary
            AND NOT ix.indisunique
          GROUP BY i.relname, ix.indisunique;
        `;

        const indexResult = await mainClient.query(indexQuery, [tableName]);
        for (const row of indexResult.rows) {
          try {
            const createIndexStmt = `CREATE INDEX ${row.index_name} ON ${tableName} (${row.columns});`;
            await client.query(createIndexStmt);
            console.log(`[Archive DB] ✓ Created index ${row.index_name}`);
          } catch (idxErr) {
            console.warn(`[Archive DB] Could not create index ${row.index_name}:`, idxErr.message);
          }
        }

        return true;
      } else {
        // Table exists, verify column compatibility
        console.log(`[Archive DB] Table ${tableName} already exists in archive database`);
        return true;
      }
    } finally {
      mainClient.release();
    }
  } catch (error) {
    console.error(`[Archive DB] Error ensuring table structure for ${tableName}:`, error.message);
    console.error(`[Archive DB] Stack:`, error.stack);
    return false;
  } finally {
    client.release();
  }
}

/**
 * Get list of all tables in archive database
 */
async function getArchiveTables() {
  const query = `
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
    AND table_type = 'BASE TABLE'
    ORDER BY table_name;
  `;

  const result = await archivePool.query(query);
  return result.rows.map(row => row.table_name);
}

/**
 * Get record count for a table in archive database
 */
async function getTableRecordCount(tableName) {
  const query = `SELECT COUNT(*) as count FROM ${tableName}`;
  const result = await archivePool.query(query);
  return parseInt(result.rows[0].count);
}

/**
 * Get primary key columns for a table
 * @param {string} tableName - Name of table
 * @returns {string|null} Comma-separated list of primary key columns or null
 */
async function getPrimaryKeyColumns(tableName) {
  try {
    const query = `
      SELECT string_agg(a.attname, ', ' ORDER BY array_position(conkey, a.attnum)) as pk_columns
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(c.conkey)
      WHERE t.relname = $1
        AND c.contype = 'p'
      GROUP BY c.conname;
    `;
    const result = await archivePool.query(query, [tableName]);
    return result.rows[0]?.pk_columns || null;
  } catch (error) {
    console.error(`[Archive DB] Error getting primary key for ${tableName}:`, error.message);
    return null;
  }
}

module.exports = {
  archivePool,
  archiveConfigured,
  ArchiveNotConfiguredError,
  ensureTableStructure,
  ensureExtensions,
  getArchiveTables,
  getTableRecordCount,
  getPrimaryKeyColumns
};
