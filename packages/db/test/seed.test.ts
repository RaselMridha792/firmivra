// "Seed loads" (R0 done-when): the real seed runs against the test database, twice (it must be
// safe to run again), and afterwards every table has rows and every firm table has LVP rows.
// A new table without seed data, or a rule change that breaks the seed, fails here.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { FirmApplicationRecord } from '@firmivra/types';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { SEED_LVP_APPLICATION_OLD_DATA, SEED_PLATFORM_IDS } from '../prisma/seed-data.js';

const urls = inject('dbUrls');
const client = new pg.Client({ connectionString: urls.owner });
const DB_PACKAGE_DIR = fileURLToPath(new URL('..', import.meta.url));

const runSeed = () =>
  execFileSync('pnpm', ['exec', 'tsx', 'prisma/seed.ts'], {
    cwd: DB_PACKAGE_DIR,
    env: { ...process.env, DATABASE_URL: urls.owner },
    stdio: 'pipe',
    shell: process.platform === 'win32',
  });

beforeAll(() => client.connect());
afterAll(() => client.end());

describe('seed', () => {
  it('loads, runs again, and leaves rows in every table and LVP rows in every firm table', async () => {
    runSeed();
    runSeed();

    const { rows: lvp } = await client.query<{ id: string }>(
      `SELECT id FROM businesses WHERE slug = 'lvp'`,
    );
    expect(lvp).toHaveLength(1);
    // A deadline seeded with reminders of its own does not follow the firm's default (#91).
    const { rows: follows } = await client.query(`
      SELECT d.name FROM compliance_deadlines d
      JOIN compliance_deadline_reminders r ON r.deadline_id = d.id WHERE d.reminders_inherited`);
    expect(follows).toEqual([]);
    const lvpId = lvp[0]!.id;

    const { rows: tables } = await client.query<{ name: string; tenant: boolean }>(`
      SELECT c.relname AS name,
             EXISTS (SELECT 1 FROM information_schema.columns k
                     WHERE k.table_schema = 'public' AND k.table_name = c.relname
                       AND k.column_name = 'business_id') AS tenant
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> '_prisma_migrations'`);
    expect(tables.length).toBeGreaterThan(40);

    // platform_firm_subscriptions: no backfill for existing firms (R0 stage A, Rasel's change C);
    // a missing row means no plan limits until stage B or the demo seed adds one. The seed also
    // gives the mapped CEO no individual permission override, so that table stays empty too.
    const knownEmpty = [
      // Appointments Review 4 (R10): written only by a lead's unsigned submit for a service whose
      // client agreement is off; the seed has none.
      'intake_legal_acceptances',
      // Bookkeeping Review 3 (N6): written only when a client acknowledges an agreement version from an
      // announcement that links it; the seed has none.
      'agreement_acknowledgments',
      // Business entities are optional: an existing firm keeps its firm-level invoice identity
      // until a manager creates a separate one.
      'business_entities',
      // Orders exist only after a client or staff member runs checkout; none is seeded.
      'package_orders',
      // Q35 Website Management: no embed origin until Super Admin authorizes one.
      'platform_embed_origins',
      // SA-SYS-F8 (Nov 29): no platform restriction or firm lock until someone sets one.
      'platform_setting_restrictions',
      'firm_setting_policies',
      // Tax Planning Review 2 (Nov 14): no plan history or firm resource until a firm acts.
      'tax_plan_events',
      'tax_planning_resources',
      // Staff sign-off is recorded only after a member approves a finalized plan version.
      'tax_plan_staff_approvals',
      'platform_firm_subscriptions',
      'platform_member_permission_overrides',
      // Stage B3: no subscription, so no subscription history (no backfill, change C).
      'platform_subscription_changes',
      // Stage C1: a settlement's items are the processor's own payments, refunds and fees, which come
      // with a processor connection; the sample client's settlement is matched to its bank deposit only.
      'bookkeeping_settlement_items',
      // Staff import previews live for an hour between an upload and its confirm; a seeded one
      'staff_import_previews',
      // Templates Review 3 (T75): tenant-scoped links/opt-outs/approvals; no rows until a firm acts.
      'esign_template_links',
      'communication_audience_groups',
      'communication_opt_outs',
      'announcement_unsubscribe_tokens',
      'template_workflow_links',
      'service_template_links',
      'bookkeeping_draft_approvals',
      'esign_folders',
      // Firm Sign FS-N12: a row is written only when a sent request is corrected; the seed has none.
      'esign_corrections',
      // Templates R3-R09: a group share exists only after staff share a template with a group.
      'message_template_group_shares',
      // Templates M03: an appointment type has no default template until staff choose one.
      'appointment_type_templates',
      // would be gone (no longer read) within the hour.
      'staff_import_previews',
      // The daily MRR rollup is the platform job's to write; the regular seed has no subscriptions.
      'platform_mrr_daily',
      // r1_locations_roles_links (Oct 21): seeding is paused until the screens and APIs are done
      // (Rasel); their seed rows come then.
      'firm_office_services',
      'firm_office_hours',
      'firm_office_actions',
      'custom_roles',
      'custom_role_permissions',
      'document_links',
      'document_link_codes',
      'firm_office_members',
      // Client Portal Review 3 R16 and R10 (Dec 27): no staff chosen means every active member, and a
      // pay link is made when an invoice's email goes out; neither is seeded.
      'appointment_type_staff',
      'invoice_pay_links',
      // r1_intake_staff_settings (Oct 24): R60's job titles start from the staff records'
      // titles when the migration runs (a fresh test database has none yet), and a firm's
      // security defaults row appears with its first save; seeding stays paused (Rasel).
      'staff_job_titles',
      'staff_security_defaults',
      // R60's requests 7 and 11 (Oct 24): a firm's licenses come from Firmivra (admin scope),
      // and its saved work schedules start from the staff records' schedules when the migration
      // runs (a fresh test database has none yet); seeding stays paused (Rasel).
      'firm_licenses',
      'staff_work_schedules',
      // R60's request 13 (Oct 25): staff phone codes are short lived and never seeded.
      'staff_phone_codes',
      // R55's Client Sign-ups (Oct 25): match candidates, call verifications and operations are
      // written by the sign-up review as it runs, never seeded.
      'client_signup_match_candidates',
      'client_signup_verifications',
      'client_signup_operations',
      // R55's D4 (Oct 25): a firm has no card templates until it saves one (the defaults are not
      // rows), never seeded.
      'dashboard_card_templates',
      // Octavia's TX-F19 (Oct 26): a return has no validation issues until a reviewer raises one,
      // never seeded.
      'tax_return_validation_issues',
      // Octavia's AU-F31 (Oct 29): none until a member confirms an external event by hand; the
      // synthetic QA seed on dev adds them (Rasel's card), not this local seed.
      'automation_event_confirmations',
      // Automations Review 3 R03: custom fields and provider events appear only after a firm configures them.
      'automation_custom_fields',
      'automation_integration_events',
      // Reports Review 3: the app writes a delivery when a schedule runs and a version when a report
      // is saved; the seed does neither.
      'report_deliveries',
      'report_definition_versions',
      // PRT-3 (Nov 7): no row means the defaults, so a firm has none until it changes a switch.
      'client_portal_settings',
      // The Nov 7 batch: the client timeline, lead follow-ups and staff draft files start empty (the
      // follow-ups' backfill finds no lead with a next action before the seed runs).
      'client_timeline_entries',
      'lead_follow_ups',
      'staff_draft_attachments',
      // Firm application review (Nov 7): no request, response or file until a reviewer asks.
      'firm_application_info_requests',
      'firm_application_responses',
      'firm_application_response_files',
      // Firm application response codes (Nov 10): none until an applicant opens a request's link.
      'firm_application_response_codes',
      // Firm closure (Nov 10) and Q32: no grant, code, log or exceptional-access request until a
      // firm closes, a code is sent or a request is made.
      // Review 2 (R1's handoff, Nov 14): none until staff enter an account's opening balance.
      'bookkeeping_opening_balances',
      'firm_data_download_grants',
      'firm_data_download_codes',
      'firm_data_download_log',
      'firm_exceptional_access_requests',
      // Q36 task collaboration: acknowledgement and discussion rows appear only after task activity.
      'task_acknowledgements',
      'task_comments',
      // SA-BIL-A2 / A2a: dispute and payment retry attempt rows appear only after billing failures/disputes.
      'platform_disputes',
      'platform_payment_attempts',
      // Q35 CRM (Nov 25): no consent, journey, enrollment, step, demo request or appointment
      // until the Super Admin team uses the CRM.
      'sales_lead_consents',
      'sales_nurture_journeys',
      'sales_nurture_journey_versions',
      'sales_nurture_enrollments',
      'sales_nurture_executions',
      'sales_demo_requests',
      'sales_demo_appointments',
      // FIR-70: a website inquiry exists only after a visitor sends one.
      'website_inquiries',
    ];
    const empty: string[] = [];
    for (const t of tables) {
      const sql = t.tenant
        ? `SELECT count(*)::int AS n FROM "${t.name}" WHERE business_id = $1`
        : `SELECT count(*)::int AS n FROM "${t.name}"`;
      const { rows } = await client.query<{ n: number }>(sql, t.tenant ? [lvpId] : []);
      if (rows[0]!.n === 0 && !knownEmpty.includes(t.name)) empty.push(t.name);
    }
    expect(empty).toEqual([]);

    // Every LVP answer is a question of its stored form (the form engine refuses other keys).
    const { rows: strays } = await client.query(
      `SELECT k.key FROM intake_submissions s
         JOIN intakes i ON i.id = s.intake_id JOIN intake_forms f ON f.id = i.form_id
         CROSS JOIN jsonb_object_keys(s.answers) AS k(key)
       WHERE s.business_id = $1 AND NOT jsonb_path_exists(f.definition,
         '$.steps[*].sections[*].fields[*] ? (@.key == $k)', jsonb_build_object('k', k.key))`,
      [lvpId],
    );
    expect(strays).toEqual([]);

    // Every id the seed leaves is a UUID the API contracts' z.uuid() accepts (a seeded firm's
    // lists fail to load on one that isn't).
    const { rows: uuidColumns } = await client.query<{
      table: string;
      column: string;
      array: boolean;
    }>(`
      SELECT table_name AS table, column_name AS column, udt_name = '_uuid' AS array
      FROM information_schema.columns
      WHERE table_schema = 'public' AND udt_name IN ('uuid', '_uuid') ORDER BY 1, 2`);
    expect(uuidColumns.length).toBeGreaterThan(100);
    const refused: string[] = [];
    let checked = 0;
    for (const { table, column, array } of uuidColumns) {
      const values = array ? `unnest("${column}")` : `"${column}"`;
      const { rows } = await client.query<{ id: string }>(
        `SELECT DISTINCT v::text AS id FROM (SELECT ${values} AS v FROM "${table}") s
         WHERE v IS NOT NULL`,
      );
      checked += rows.length;
      for (const { id } of rows) {
        if (!z.uuid().safeParse(id).success) refused.push(`${table}.${column} ${id}`);
      }
    }
    expect(checked).toBeGreaterThan(1000);
    expect(refused).toEqual([]);
  }, 180_000);

  it("stores LVP's application form so the review page reads it, and repairs an older seed's", async () => {
    // The API's StoredApplication: what the Super Admin's review page reads (formReadable).
    const R = FirmApplicationRecord.shape;
    const StoredApplication = z.object({
      business: R.business.unwrap().omit({ einLast4: true }),
      primaryAdmin: R.primaryAdmin.unwrap(),
      account: R.account.unwrap(),
      credentials: R.credentials,
    });
    const lvpApplication = async () => {
      const { rows } = await client.query<{ data: unknown; contact_phone: string | null }>(
        `SELECT data, contact_phone FROM firm_applications WHERE id = $1`,
        [SEED_PLATFORM_IDS.lvpApplication],
      );
      return rows[0]!;
    };

    const seeded = await lvpApplication();
    expect(StoredApplication.safeParse(seeded.data).success).toBe(true);
    expect(seeded.contact_phone).toBe('+14045550100');

    // An older seed's row, written in platform scope as the seed writes it.
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.scope', 'platform', true)`);
    await client.query(
      `UPDATE firm_applications SET data = $2, contact_phone = NULL WHERE id = $1`,
      [SEED_PLATFORM_IDS.lvpApplication, SEED_LVP_APPLICATION_OLD_DATA],
    );
    await client.query('COMMIT');
    expect(StoredApplication.safeParse((await lvpApplication()).data).success).toBe(false);
    runSeed();
    expect(await lvpApplication()).toEqual(seeded);
  }, 120_000);
});
