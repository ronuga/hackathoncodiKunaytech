import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Env } from '../config/env.js';

const MIGRATIONS = [
  `CREATE TABLE businesses (
     id          TEXT PRIMARY KEY,
     user_id     TEXT NOT NULL,
     name        TEXT NOT NULL,
     logo        BLOB,
     logo_type   TEXT,
     created_at  INTEGER NOT NULL,
     updated_at  INTEGER NOT NULL
   );
   CREATE INDEX businesses_user ON businesses (user_id, created_at);
   CREATE TABLE user_settings (
     user_id         TEXT PRIMARY KEY,
     active_profile  TEXT NOT NULL DEFAULT 'personal'
   );`,
  `CREATE TABLE charges (
     id             TEXT PRIMARY KEY,
     user_id        TEXT NOT NULL,
     method         TEXT NOT NULL,
     pey_id         TEXT NOT NULL,
     qr_string      TEXT,
     link_url       TEXT,
     phone_last4    TEXT,
     amount_cents   INTEGER NOT NULL,
     concept        TEXT NOT NULL,
     business_id    TEXT,
     business_name  TEXT,
     status         TEXT NOT NULL DEFAULT 'pending',
     expires_at     INTEGER,
     paid_at        INTEGER,
     checked_at     INTEGER NOT NULL DEFAULT 0,
     pey_account    TEXT,
     created_at     INTEGER NOT NULL
   );
   CREATE INDEX charges_user ON charges (user_id, created_at);`,
  `ALTER TABLE charges ADD COLUMN tutorial_at INTEGER;`,
  `ALTER TABLE user_settings ADD COLUMN tutorial_at INTEGER;
   ALTER TABLE user_settings ADD COLUMN tutorial_method TEXT;`,
  `ALTER TABLE user_settings ADD COLUMN show_help INTEGER NOT NULL DEFAULT 1;`,
  `ALTER TABLE user_settings ADD COLUMN auto_tutorial INTEGER NOT NULL DEFAULT 0;`,
  `ALTER TABLE charges ADD COLUMN phone TEXT;
   ALTER TABLE charges ADD COLUMN num_ref TEXT;
   ALTER TABLE charges ADD COLUMN expiration INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE charges ADD COLUMN replaced_by TEXT;
   CREATE TABLE charge_events (
     id          INTEGER PRIMARY KEY AUTOINCREMENT,
     charge_id   TEXT NOT NULL,
     kind        TEXT NOT NULL,
     detail      TEXT,
     created_at  INTEGER NOT NULL
   );
   CREATE INDEX charge_events_charge ON charge_events (charge_id, created_at);`,
  `INSERT INTO charge_events (charge_id, kind, detail, created_at)
   SELECT c.id, 'created', CASE WHEN c.method = 'push' THEN c.phone ELSE NULL END, c.created_at
   FROM charges c
   WHERE NOT EXISTS (
     SELECT 1 FROM charge_events e WHERE e.charge_id = c.id AND e.kind = 'created'
   );`,
  `CREATE TABLE customers (
     id           TEXT PRIMARY KEY,
     user_id      TEXT NOT NULL,
     payer_hash   TEXT NOT NULL,
     bank_code    INTEGER,
     account_type INTEGER,
     created_at   INTEGER NOT NULL,
     last_seen_at INTEGER NOT NULL,
     visits       INTEGER NOT NULL DEFAULT 0,
     spent_cents  INTEGER NOT NULL DEFAULT 0,
     UNIQUE (user_id, payer_hash)
   );
   CREATE INDEX customers_user ON customers (user_id, last_seen_at);
   ALTER TABLE charges ADD COLUMN customer_id TEXT;`,
  `ALTER TABLE businesses ADD COLUMN code TEXT;
   ALTER TABLE businesses ADD COLUMN pey_account TEXT;
   ALTER TABLE businesses ADD COLUMN owner_name TEXT;
   ALTER TABLE businesses ADD COLUMN owner_email TEXT;
   CREATE UNIQUE INDEX businesses_code ON businesses (code);
   CREATE TABLE business_members (
     business_id  TEXT NOT NULL,
     user_id      TEXT NOT NULL,
     email        TEXT NOT NULL,
     name         TEXT NOT NULL,
     role         TEXT NOT NULL,
     caja         TEXT NOT NULL,
     created_at   INTEGER NOT NULL,
     PRIMARY KEY (business_id, user_id)
   );
   CREATE INDEX business_members_user ON business_members (user_id);
   CREATE TABLE business_invites (
     id           TEXT PRIMARY KEY,
     business_id  TEXT NOT NULL,
     kind         TEXT NOT NULL,
     email        TEXT NOT NULL,
     name         TEXT,
     user_id      TEXT,
     role         TEXT NOT NULL,
     caja         TEXT NOT NULL,
     created_by   TEXT NOT NULL,
     created_at   INTEGER NOT NULL,
     UNIQUE (business_id, email)
   );
   CREATE INDEX business_invites_email ON business_invites (email);
   ALTER TABLE charges ADD COLUMN created_by TEXT;
   ALTER TABLE charges ADD COLUMN caja TEXT;`,
  `CREATE TABLE catalogs (
     id           TEXT PRIMARY KEY,
     business_id  TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
     name         TEXT NOT NULL,
     whatsapp     TEXT NOT NULL DEFAULT '',
     data         TEXT NOT NULL,
     published    INTEGER NOT NULL DEFAULT 0,
     created_at   INTEGER NOT NULL,
     updated_at   INTEGER NOT NULL
   );
   CREATE INDEX catalogs_business ON catalogs (business_id, updated_at);`,
  `ALTER TABLE catalogs ADD COLUMN published_data TEXT;
   UPDATE catalogs SET published_data = data WHERE published = 1;`,
  `ALTER TABLE catalogs ADD COLUMN delivery TEXT;
   CREATE TABLE orders (
     id              TEXT PRIMARY KEY,
     number          TEXT NOT NULL,
     catalog_id      TEXT NOT NULL,
     business_id     TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
     charge_id       TEXT NOT NULL,
     customer_name   TEXT NOT NULL,
     customer_phone  TEXT NOT NULL,
     method          TEXT,
     address         TEXT,
     note            TEXT NOT NULL DEFAULT '',
     items           TEXT NOT NULL,
     subtotal_cents  INTEGER NOT NULL,
     shipping_cents  INTEGER NOT NULL DEFAULT 0,
     total_cents     INTEGER NOT NULL,
     fulfillment     TEXT NOT NULL DEFAULT 'nuevo',
     created_at      INTEGER NOT NULL,
     updated_at      INTEGER NOT NULL
   );
   CREATE INDEX orders_business ON orders (business_id, created_at);
   CREATE INDEX orders_charge ON orders (charge_id);`,
  `CREATE TABLE loyalty_programs (
     business_id  TEXT PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
     design       TEXT NOT NULL,
     active       INTEGER NOT NULL DEFAULT 0,
     started_at   INTEGER,
     created_at   INTEGER NOT NULL,
     updated_at   INTEGER NOT NULL
   );
   CREATE TABLE loyalty_redemptions (
     id           TEXT PRIMARY KEY,
     business_id  TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
     customer_id  TEXT NOT NULL,
     stamps_used  INTEGER NOT NULL,
     reward       TEXT NOT NULL,
     created_by   TEXT NOT NULL,
     created_at   INTEGER NOT NULL
   );
   CREATE INDEX loyalty_redemptions_customer ON loyalty_redemptions (business_id, customer_id);
   CREATE INDEX charges_business_customer ON charges (business_id, customer_id);`,
  `ALTER TABLE loyalty_redemptions ADD COLUMN milestone INTEGER;
   ALTER TABLE loyalty_redemptions ADD COLUMN cycle INTEGER;`,
  `CREATE TABLE cash_shifts (
     id              TEXT PRIMARY KEY,
     business_id     TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
     caja            TEXT NOT NULL,
     opened_by       TEXT NOT NULL,
     opened_by_name  TEXT NOT NULL DEFAULT '',
     opened_at       INTEGER NOT NULL,
     opening_cents   INTEGER NOT NULL DEFAULT 0,
     status          TEXT NOT NULL DEFAULT 'open',
     closed_by       TEXT,
     closed_at       INTEGER,
     counted_cents   INTEGER,
     counted_detail  TEXT,
     note            TEXT NOT NULL DEFAULT '',
     report          TEXT
   );
   CREATE INDEX cash_shifts_business ON cash_shifts (business_id, opened_at);
   CREATE TABLE cash_movements (
     id            TEXT PRIMARY KEY,
     shift_id      TEXT NOT NULL REFERENCES cash_shifts(id) ON DELETE CASCADE,
     kind          TEXT NOT NULL,
     amount_cents  INTEGER NOT NULL,
     note          TEXT NOT NULL DEFAULT '',
     created_by    TEXT NOT NULL,
     created_at    INTEGER NOT NULL
   );
   CREATE INDEX cash_movements_shift ON cash_movements (shift_id, created_at);`,
  `ALTER TABLE businesses ADD COLUMN accepts_cash INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE cash_shifts ADD COLUMN cash_enabled INTEGER NOT NULL DEFAULT 0;`,
  `CREATE TABLE promotions (
     id TEXT PRIMARY KEY,
     business_id TEXT NOT NULL,
     data TEXT NOT NULL,
     code TEXT,
     active INTEGER NOT NULL DEFAULT 1,
     archived INTEGER NOT NULL DEFAULT 0,
     created_by TEXT,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   );
   CREATE INDEX promotions_business ON promotions (business_id, archived);
   CREATE TABLE promotion_uses (
     charge_id TEXT NOT NULL,
     promotion_id TEXT NOT NULL,
     business_id TEXT NOT NULL,
     discount_cents INTEGER NOT NULL,
     code TEXT,
     created_at INTEGER NOT NULL,
     PRIMARY KEY (charge_id, promotion_id)
   );
   CREATE INDEX promotion_uses_promotion ON promotion_uses (promotion_id);
   CREATE TABLE promotion_codes (
     code TEXT PRIMARY KEY,
     promotion_id TEXT NOT NULL,
     business_id TEXT NOT NULL,
     customer_id TEXT,
     issued_charge_id TEXT NOT NULL UNIQUE,
     used_charge_id TEXT,
     expires_at INTEGER,
     created_at INTEGER NOT NULL
   );
   CREATE INDEX promotion_codes_promotion ON promotion_codes (promotion_id);
   ALTER TABLE orders ADD COLUMN discount_cents INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE orders ADD COLUMN promotions TEXT;`,
  `CREATE TABLE assistant_conversations (
     id          TEXT PRIMARY KEY,
     user_id     TEXT NOT NULL,
     title       TEXT NOT NULL,
     created_at  INTEGER NOT NULL,
     updated_at  INTEGER NOT NULL
   );
   CREATE INDEX assistant_conversations_user ON assistant_conversations (user_id, updated_at);
   CREATE TABLE assistant_messages (
     id               INTEGER PRIMARY KEY AUTOINCREMENT,
     conversation_id  TEXT NOT NULL REFERENCES assistant_conversations(id) ON DELETE CASCADE,
     role             TEXT NOT NULL,
     text             TEXT NOT NULL,
     reply            TEXT,
     created_at       INTEGER NOT NULL
   );
   CREATE INDEX assistant_messages_conversation ON assistant_messages (conversation_id, id);`,
  `CREATE TABLE invoice_settings (
     business_id     TEXT PRIMARY KEY,
     rfc             TEXT NOT NULL DEFAULT '',
     name            TEXT NOT NULL DEFAULT '',
     regime          TEXT NOT NULL DEFAULT '',
     zip             TEXT NOT NULL DEFAULT '',
     tax             TEXT NOT NULL DEFAULT 'iva16',
     product_code    TEXT NOT NULL DEFAULT '01010101',
     unit_code       TEXT NOT NULL DEFAULT 'H87',
     series          TEXT NOT NULL DEFAULT 'C',
     next_folio      INTEGER NOT NULL DEFAULT 1,
     enabled         INTEGER NOT NULL DEFAULT 0,
     csd_rfc         TEXT,
     csd_serial      TEXT,
     csd_expires_at  INTEGER,
     updated_at      INTEGER NOT NULL
   );
   CREATE TABLE invoices (
     id           TEXT PRIMARY KEY,
     business_id  TEXT NOT NULL,
     kind         TEXT NOT NULL DEFAULT 'cliente',
     charge_id    TEXT,
     status       TEXT NOT NULL,
     receiver     TEXT,
     email        TEXT,
     series       TEXT,
     folio        TEXT,
     provider_id  TEXT,
     uuid         TEXT,
     total_cents  INTEGER NOT NULL,
     error        TEXT,
     sandbox      INTEGER NOT NULL DEFAULT 1,
     period       TEXT,
     created_at   INTEGER NOT NULL,
     issued_at    INTEGER,
     canceled_at  INTEGER
   );
   CREATE INDEX invoices_business ON invoices (business_id, created_at);
   CREATE INDEX invoices_charge ON invoices (charge_id);
   CREATE TABLE invoice_charges (
     invoice_id  TEXT NOT NULL,
     charge_id   TEXT NOT NULL,
     PRIMARY KEY (invoice_id, charge_id)
   );
   CREATE INDEX invoice_charges_charge ON invoice_charges (charge_id);
   CREATE TABLE fiscal_profiles (
     owner_id     TEXT NOT NULL,
     customer_id  TEXT NOT NULL,
     data         TEXT NOT NULL,
     updated_at   INTEGER NOT NULL,
     PRIMARY KEY (owner_id, customer_id)
   );`,
  `CREATE INDEX charges_live_created ON charges (created_at, id) WHERE replaced_by IS NULL;
   CREATE INDEX charges_live_business_created
     ON charges (business_id, created_at, id) WHERE replaced_by IS NULL;
   CREATE INDEX charges_live_amounts
     ON charges (user_id, status, amount_cents, paid_at, business_id) WHERE replaced_by IS NULL;
   CREATE INDEX charges_live_amounts_by
     ON charges (created_by, status, amount_cents, paid_at, user_id, business_id)
     WHERE replaced_by IS NULL;
   CREATE INDEX charges_live_amounts_business
     ON charges (business_id, status, amount_cents, paid_at, user_id, created_by)
     WHERE replaced_by IS NULL;
   CREATE INDEX charge_events_kind ON charge_events (kind, created_at);
   CREATE INDEX charges_tutorial ON charges (user_id, tutorial_at) WHERE tutorial_at IS NOT NULL;`,
  `ALTER TABLE orders ADD COLUMN pickup TEXT;`,
  `CREATE TABLE personal_qr (
     user_id     TEXT PRIMARY KEY,
     pey_id      TEXT NOT NULL,
     qr_string   TEXT NOT NULL,
     concept     TEXT NOT NULL,
     created_at  INTEGER NOT NULL
   );`,
];

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  readonly db: DatabaseSync;

  constructor(config: ConfigService<Env, true>) {
    const path = config.get('DATABASE_PATH', { infer: true });
    if (path !== ':memory:')
      mkdirSync(dirname(resolve(path)), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  onModuleDestroy(): void {
    this.db.close();
  }

  private migrate(): void {
    const { user_version: current } = this.db
      .prepare('PRAGMA user_version')
      .get() as {
      user_version: number;
    };
    for (let version = current; version < MIGRATIONS.length; version++) {
      this.db.exec('BEGIN');
      try {
        this.db.exec(MIGRATIONS[version]);
        this.db.exec(`PRAGMA user_version = ${version + 1}`);
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
      this.logger.log(`Base de datos actualizada a la versión ${version + 1}`);
    }
  }
}
