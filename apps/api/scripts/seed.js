import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { getPool } from '../src/db.js';

// Demo account for LOCAL / seeded demo use only. Change or remove it
// before using this app with real customer data.
export const DEMO_EMAIL = 'demo@crm.local';
export const DEMO_PASSWORD = 'Demo1234!';

const daysFromNow = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
};

async function main() {
  const pool = getPool();
  if (!pool) {
    console.error('DATABASE_URL is not set. Run migrations first (npm run migrate).');
    process.exit(1);
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
    const { rows: [user] } = await client.query(
      `INSERT INTO users (name, email, password_hash) VALUES ($1,$2,$3)
       ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
       RETURNING *`,
      ['Demo User', DEMO_EMAIL, hash],
    );

    // Recreate the demo workspace from scratch so seeding is idempotent.
    await client.query("DELETE FROM workspaces WHERE slug = 'acme-demo'");
    const { rows: [ws] } = await client.query(
      `INSERT INTO workspaces (name, slug, created_by) VALUES ('Acme Demo', 'acme-demo', $1) RETURNING *`,
      [user.id],
    );
    await client.query(
      "INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1,$2,'owner')",
      [ws.id, user.id],
    );

    const companies = {};
    for (const [key, name, industry, website, size, location] of [
      ['northwind', 'Northwind Traders', 'Retail', 'https://example.com/northwind', '51-200', 'Seattle, US'],
      ['globex', 'Globex Corporation', 'Technology', 'https://example.com/globex', '201-1000', 'Austin, US'],
      ['initech', 'Initech', 'Software', 'https://example.com/initech', '11-50', 'Denver, US'],
      ['umbrella', 'Umbrella Health', 'Healthcare', 'https://example.com/umbrella', '1000+', 'Chicago, US'],
    ]) {
      const { rows } = await client.query(
        `INSERT INTO companies (workspace_id, name, industry, website, size, location, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [ws.id, name, industry, website, size, location, user.id],
      );
      companies[key] = rows[0];
    }

    const contacts = {};
    for (const [key, first, last, email, title, status, company] of [
      ['ava', 'Ava', 'Chen', 'ava.chen@example.com', 'VP of Operations', 'customer', 'northwind'],
      ['marcus', 'Marcus', 'Webb', 'marcus.webb@example.com', 'Head of Sales', 'active', 'globex'],
      ['sofia', 'Sofia', 'Rossi', 'sofia.rossi@example.com', 'Product Manager', 'active', 'initech'],
      ['liam', 'Liam', "O'Connor", 'liam.oconnor@example.com', 'IT Director', 'lead', 'umbrella'],
      ['priya', 'Priya', 'Nair', 'priya.nair@example.com', 'Founder', 'lead', 'initech'],
    ]) {
      const { rows } = await client.query(
        `INSERT INTO contacts (workspace_id, company_id, first_name, last_name, email, title, status, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [ws.id, companies[company].id, first, last, email, title, status, user.id],
      );
      contacts[key] = rows[0];
    }

    const deals = {};
    for (const [key, title, value, stage, closeIn, company, contact] of [
      ['rollout', 'Northwind — annual platform rollout', 48000, 'negotiation', 14, 'northwind', 'ava'],
      ['expansion', 'Globex — team expansion (120 seats)', 36500, 'proposal', 21, 'globex', 'marcus'],
      ['pilot', 'Initech — pilot programme', 9500, 'qualified', 10, 'initech', 'sofia'],
      ['compliance', 'Umbrella Health — compliance suite', 72000, 'lead', 45, 'umbrella', 'liam'],
      ['renewal', 'Northwind — support renewal', 18000, 'won', -6, 'northwind', 'ava'],
      ['starter', 'Initech — starter plan', 4200, 'won', -20, 'initech', 'priya'],
    ]) {
      const { rows } = await client.query(
        `INSERT INTO deals (workspace_id, company_id, contact_id, owner_id, title, value, stage, close_date)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [ws.id, companies[company].id, contacts[contact].id, user.id, title, value, stage, daysFromNow(closeIn)],
      );
      deals[key] = rows[0];
    }

    for (const [title, status, priority, dueIn, contact, deal] of [
      ['Send revised proposal to Globex', 'in_progress', 'high', 1, 'marcus', 'expansion'],
      ['Book security review with Umbrella Health', 'todo', 'high', 3, 'liam', 'compliance'],
      ['Follow up on Initech pilot feedback', 'todo', 'medium', 2, 'sofia', 'pilot'],
      ['Prepare Northwind contract redlines', 'todo', 'medium', 5, 'ava', 'rollout'],
      ['Send onboarding pack to Northwind', 'done', 'low', -3, 'ava', 'renewal'],
    ]) {
      await client.query(
        `INSERT INTO tasks (workspace_id, assignee_id, contact_id, deal_id, title, status, priority, due_date, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [ws.id, user.id, contacts[contact].id, deals[deal].id, title, status, priority, daysFromNow(dueIn), user.id],
      );
    }

    for (const [type, subject, notes, company, contact, deal] of [
      ['call', 'Discovery call with Liam O’Connor', 'Compliance reporting is their top priority this quarter.', 'umbrella', 'liam', 'compliance'],
      ['meeting', 'Proposal walkthrough with Globex', 'Marcus asked for volume pricing at 120 seats.', 'globex', 'marcus', 'expansion'],
      ['email', 'Sent pilot success criteria to Sofia', 'Agreed on a 30-day pilot with weekly check-ins.', 'initech', 'sofia', 'pilot'],
      ['note', 'Northwind renewal signed', 'Support renewal closed; rollout negotiation continues.', 'northwind', 'ava', 'renewal'],
    ]) {
      await client.query(
        `INSERT INTO activities (workspace_id, company_id, contact_id, deal_id, type, subject, notes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [ws.id, companies[company].id, contacts[contact].id, deals[deal].id, type, subject, notes, user.id],
      );
    }

    await client.query('COMMIT');
    console.log(`Seed complete. Demo login (local/seeded demo only): ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => { console.error('Seed failed:', err.message); process.exit(1); });
