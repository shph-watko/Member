-- Member System initial schema for Cloudflare D1 (SQLite).
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
 id TEXT PRIMARY KEY, google_sub TEXT NOT NULL UNIQUE, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
 email_verified INTEGER NOT NULL DEFAULT 1, name TEXT NOT NULL, avatar_url TEXT,
 role TEXT NOT NULL DEFAULT 'customer' CHECK(role IN ('customer','reseller','admin','super_admin')),
 member_tier TEXT NOT NULL DEFAULT 'Bronze', points_balance INTEGER NOT NULL DEFAULT 0,
 status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended','deleted')),
 last_login_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 token_hash TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS products (
 id TEXT PRIMARY KEY, sku TEXT UNIQUE, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, description TEXT NOT NULL DEFAULT '',
 category TEXT NOT NULL CHECK(category IN ('app','game_topup','font')), image_url TEXT,
 price INTEGER NOT NULL DEFAULT 0 CHECK(price>=0), reseller_price INTEGER NOT NULL DEFAULT 0 CHECK(reseller_price>=0),
 stock INTEGER, delivery_type TEXT NOT NULL DEFAULT 'manual' CHECK(delivery_type IN ('manual','auto','api')),
 download_url TEXT, license_type TEXT, is_active INTEGER NOT NULL DEFAULT 1, sort_order INTEGER NOT NULL DEFAULT 0,
 metadata_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS product_variants (
 id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE, name TEXT NOT NULL, sku TEXT,
 price INTEGER NOT NULL DEFAULT 0 CHECK(price>=0), reseller_price INTEGER NOT NULL DEFAULT 0 CHECK(reseller_price>=0),
 stock INTEGER, is_active INTEGER NOT NULL DEFAULT 1, metadata_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS product_licenses (
 id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
 variant_id TEXT REFERENCES product_variants(id) ON DELETE SET NULL, secret_value TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'available' CHECK(status IN ('available','reserved','delivered','revoked')),
 order_id TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), delivered_at TEXT
);
CREATE TABLE IF NOT EXISTS orders (
 id TEXT PRIMARY KEY, order_number TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL REFERENCES users(id),
 reseller_id TEXT REFERENCES users(id), category TEXT, status TEXT NOT NULL DEFAULT 'pending_payment',
 payment_status TEXT NOT NULL DEFAULT 'unpaid', subtotal INTEGER NOT NULL DEFAULT 0, discount_amount INTEGER NOT NULL DEFAULT 0,
 total_amount INTEGER NOT NULL DEFAULT 0, coupon_id TEXT, customer_note TEXT, admin_note TEXT, delivery_note TEXT,
 risk_flag TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')), completed_at TEXT
);
CREATE TABLE IF NOT EXISTS order_items (
 id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
 product_id TEXT NOT NULL REFERENCES products(id), variant_id TEXT REFERENCES product_variants(id),
 product_name TEXT NOT NULL, product_category TEXT NOT NULL, quantity INTEGER NOT NULL DEFAULT 1 CHECK(quantity>0),
 unit_price INTEGER NOT NULL, total_price INTEGER NOT NULL, item_note TEXT, delivery_payload TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS order_events (
 id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE, actor_id TEXT REFERENCES users(id),
 from_status TEXT, to_status TEXT NOT NULL, note TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS payments (
 id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE, method TEXT NOT NULL DEFAULT 'manual_transfer',
 amount INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', reference TEXT, proof_url TEXT, checked_by TEXT REFERENCES users(id),
 paid_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS resellers (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','suspended')),
 reseller_code TEXT NOT NULL UNIQUE, commission_rate REAL NOT NULL DEFAULT 0, approved_by TEXT REFERENCES users(id),
 approved_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS reseller_wallets (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, balance INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS wallet_transactions (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), amount INTEGER NOT NULL,
 type TEXT NOT NULL CHECK(type IN ('topup','purchase','commission','refund','withdrawal','adjustment')),
 status TEXT NOT NULL DEFAULT 'completed', reference_type TEXT, reference_id TEXT, note TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS coupons (
 id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE COLLATE NOCASE, title TEXT NOT NULL,
 discount_type TEXT NOT NULL CHECK(discount_type IN ('fixed','percent')), discount_value INTEGER NOT NULL,
 min_order_amount INTEGER NOT NULL DEFAULT 0, max_discount INTEGER, usage_limit INTEGER,
 per_user_limit INTEGER NOT NULL DEFAULT 1, used_count INTEGER NOT NULL DEFAULT 0, starts_at TEXT, ends_at TEXT,
 is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS coupon_redemptions (
 id TEXT PRIMARY KEY, coupon_id TEXT NOT NULL REFERENCES coupons(id), user_id TEXT NOT NULL REFERENCES users(id),
 order_id TEXT REFERENCES orders(id), discount_amount INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS points_ledger (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), points INTEGER NOT NULL, type TEXT NOT NULL,
 reference_type TEXT, reference_id TEXT, note TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS vip_tiers (
 id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, min_spend INTEGER NOT NULL DEFAULT 0, points_multiplier REAL NOT NULL DEFAULT 1,
 discount_percent INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0, benefits_json TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS reviews (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), product_id TEXT NOT NULL REFERENCES products(id),
 order_id TEXT REFERENCES orders(id), rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5), title TEXT, body TEXT,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','published','hidden')),
 created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(user_id,product_id,order_id)
);
CREATE TABLE IF NOT EXISTS affiliate_profiles (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL UNIQUE REFERENCES users(id), referral_code TEXT NOT NULL UNIQUE,
 commission_rate REAL NOT NULL DEFAULT 5, status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS affiliate_visits (
 id TEXT PRIMARY KEY, affiliate_id TEXT NOT NULL REFERENCES affiliate_profiles(id), visitor_hash TEXT,
 converted_order_id TEXT REFERENCES orders(id), created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS affiliate_commissions (
 id TEXT PRIMARY KEY, affiliate_id TEXT NOT NULL REFERENCES affiliate_profiles(id), order_id TEXT NOT NULL REFERENCES orders(id),
 amount INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS flash_sales (
 id TEXT PRIMARY KEY, title TEXT NOT NULL, starts_at TEXT NOT NULL, ends_at TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'scheduled', created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS flash_sale_items (
 id TEXT PRIMARY KEY, flash_sale_id TEXT NOT NULL REFERENCES flash_sales(id) ON DELETE CASCADE,
 product_id TEXT NOT NULL REFERENCES products(id), sale_price INTEGER NOT NULL, quota INTEGER, sold_count INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS tickets (
 id TEXT PRIMARY KEY, ticket_number TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL REFERENCES users(id),
 order_id TEXT REFERENCES orders(id), subject TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'general',
 priority TEXT NOT NULL DEFAULT 'normal', status TEXT NOT NULL DEFAULT 'open',
 created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS ticket_messages (
 id TEXT PRIMARY KEY, ticket_id TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
 sender_id TEXT NOT NULL REFERENCES users(id), message TEXT NOT NULL, attachment_url TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS refund_claims (
 id TEXT PRIMARY KEY, claim_number TEXT NOT NULL UNIQUE, order_id TEXT NOT NULL REFERENCES orders(id),
 user_id TEXT NOT NULL REFERENCES users(id), reason TEXT NOT NULL, details TEXT, evidence_url TEXT,
 status TEXT NOT NULL DEFAULT 'pending', refund_amount INTEGER, reviewed_by TEXT REFERENCES users(id),
 admin_note TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS notifications (
 id TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id) ON DELETE CASCADE, target_role TEXT,
 title TEXT NOT NULL, body TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'info', link TEXT, read_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS email_logs (
 id TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id), recipient TEXT NOT NULL, subject TEXT NOT NULL,
 template_key TEXT NOT NULL, status TEXT NOT NULL, provider_id TEXT, error_message TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS delivery_jobs (
 id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id), order_item_id TEXT REFERENCES order_items(id),
 mode TEXT NOT NULL DEFAULT 'manual', status TEXT NOT NULL DEFAULT 'queued', request_json TEXT, result_json TEXT,
 attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), completed_at TEXT
);
CREATE TABLE IF NOT EXISTS activity_logs (
 id TEXT PRIMARY KEY, actor_id TEXT REFERENCES users(id), actor_name TEXT, action TEXT NOT NULL, entity_type TEXT NOT NULL,
 entity_id TEXT, summary TEXT NOT NULL, ip_hash TEXT, metadata_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_products_category_active ON products(category,is_active,sort_order);
CREATE INDEX IF NOT EXISTS idx_orders_user_created ON orders(user_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders(status,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_category ON orders(category);
CREATE INDEX IF NOT EXISTS idx_order_events_order ON order_events(order_id,created_at);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id,read_at,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tickets_user ON tickets(user_id,status,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reviews_product ON reviews(product_id,status,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_delivery_status ON delivery_jobs(status,created_at DESC);
INSERT OR IGNORE INTO vip_tiers(id,name,min_spend,points_multiplier,discount_percent,sort_order,benefits_json) VALUES
('vip-bronze','Bronze',0,1,0,1,'["สะสมคะแนนทุกคำสั่งซื้อ"]'),
('vip-silver','Silver',300000,1.2,2,2,'["คะแนนเพิ่ม 1.2 เท่า","ส่วนลด 2%"]'),
('vip-gold','Gold',1000000,1.5,5,3,'["คะแนนเพิ่ม 1.5 เท่า","ส่วนลด 5%","สิทธิ์โปรโมชั่นพิเศษ"]'),
('vip-platinum','Platinum',3000000,2,8,4,'["คะแนนเพิ่ม 2 เท่า","ส่วนลด 8%","บริการลำดับพิเศษ"]');
INSERT OR IGNORE INTO app_settings(key,value) VALUES
('store_name','Member Digital Store'),('currency','THB'),('points_per_100_baht','1'),('order_alert_minutes','30'),('email_notifications_enabled','true');
