/* Backups (admin panel drop 4b): download a copy of the players' data, table by table, as JSON the owner keeps.
   Passwords, two-step secrets, session ids and other keys are never in it: only the tables below, and no column whose
   name looks like a secret. Cloudflare also keeps its own point-in-time history of the database (D1 Time Travel, the
   last 30 days); the panel says how to restore from it, because a restore can't be undone from here.

     GET /api/admin/backup                       the tables and how many rows each has
     GET /api/admin/backup/<table>?after=<rowid> up to 1,000 rows after that rowid: { rows, next } */
const TABLES = [
  'users', 'profiles', 'cards', 'graded_cards', 'sealed_vault', 'binders', 'binder_editions', 'user_gear', 'gear_equipped',
  'gear_purchases', 'player_stats', 'player_xp', 'quest_claims', 'shiny_unlocks', 'shiny_picks', 'wishlist', 'trade_settings',
  'trades', 'coinflips', 'jackpots', 'jackpot_entries', 'upgrades', 'battles', 'battle_seats', 'first_rips', 'friends',
  'history', 'pack_log', 'casino_sales', 'grade_runs', 'grade_bulks', 'sealed_orders', 'promos', 'promo_codes',
  'promo_redemptions', 'site_mail', 'mail_reads', 'giveaways', 'player_reports', 'user_sanctions', 'price_locks',
  'admin_state', 'admin_audit', 'beta_codes', 'beta_members',
];
const SECRET = /password|hash|secret|totp|token|cookie|recovery|session|seed/i;
const PAGE = 1000;
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

async function columns(env, table) {
  const rows = (await env.DB.prepare(`PRAGMA table_info(${table})`).all()).results || [];
  return rows.map((r) => r.name).filter((n) => !SECRET.test(n));
}

export async function backupView(env) {
  const out = [];
  for (const t of TABLES) {
    try {
      const n = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first())?.n || 0;
      out.push({ table: t, rows: Number(n) });
    } catch { /* not made yet */ }
  }
  return { tables: out, page: PAGE };
}

export async function backupPage(env, table, after = 0) {
  if (!TABLES.includes(table)) fail('Not a table that goes in a backup.', 404);
  const cols = await columns(env, table);
  if (!cols.length) fail('Nothing to copy.', 404);
  const list = cols.map((c) => `"${c.replace(/"/g, '')}"`).join(', ');
  const rows = (await env.DB.prepare(`SELECT rowid AS _rowid, ${list} FROM ${table} WHERE rowid > ? ORDER BY rowid LIMIT ${PAGE}`)
    .bind(Math.max(0, Math.trunc(Number(after)) || 0)).all()).results || [];
  return { table, columns: cols, rows, next: rows.length === PAGE ? rows[rows.length - 1]._rowid : null };
}
