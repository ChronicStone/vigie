-- The database of the demo shop, so the pages about tables have something true to show.
--   docker run -d --name shop-db -e POSTGRES_PASSWORD=shop -p 127.0.0.1:18745:5432 postgres:18-alpine
--   psql "postgres://postgres:shop@127.0.0.1:18745/postgres" -f demo/shop/database.sql
--   psql "postgres://postgres:shop@127.0.0.1:18745/postgres" -v password="'read-only'" -f deploy/app-readonly.sql
SELECT setseed(0.42);
CREATE TYPE order_status AS ENUM ('NEW', 'PAID', 'SHIPPED', 'DELIVERED', 'RETURNED', 'CANCELLED');
CREATE TYPE task_state AS ENUM ('QUEUED', 'RUNNING', 'DONE', 'FAILED', 'CANCELLED');

CREATE TABLE account (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL, country char(2) NOT NULL, created_at timestamptz NOT NULL);
INSERT INTO account (name, country, created_at)
SELECT (ARRAY['Atelier', 'Maison', 'Café', 'Librairie', 'Galerie', 'Studio'])[1 + i % 6] || ' ' || (ARRAY['Aubrac', 'Belleville', 'Corail', 'du Canal', 'Écume', 'Fontaine', 'Garance', 'Horizon', 'Indigo', 'Jonquille', 'Lagune'])[1 + i % 11], (ARRAY['FR', 'BE', 'CH', 'DE', 'ES'])[1 + i % 5], now() - i * interval '19 hours'
FROM generate_series(1, 420) i;

CREATE TABLE customer (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, account_id bigint REFERENCES account, name text NOT NULL, email text NOT NULL UNIQUE, password_hash text NOT NULL, locale text NOT NULL DEFAULT 'fr', newsletter boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL);
INSERT INTO customer (account_id, name, email, password_hash, locale, newsletter, created_at)
SELECT CASE WHEN i % 9 = 0 THEN 1 + i % 420 END, first || ' ' || last, lower(translate(first || '.' || last, 'éèëïôç ', 'eeeioc-')) || i || '@mail.example', md5(i::text), (ARRAY['fr', 'fr', 'fr', 'en', 'de'])[1 + i % 5], i % 3 = 0, now() - i * interval '31 minutes'
FROM generate_series(1, 48210) i, LATERAL (SELECT (ARRAY['Inès', 'Tom', 'Maud', 'Léo', 'Zoé', 'Noé', 'Clara', 'Hugo', 'Anna', 'Paul', 'Jeanne', 'Marius', 'Lina'])[1 + i % 13] AS first, (ARRAY['Roche', 'Verne', 'Lambert', 'Moreau', 'Caron', 'Leclerc', 'Marchand', 'Perrin', 'Garnier', 'Faure', 'Renaud', 'Colin', 'Barbier', 'Aubert', 'Vidal', 'Mercier', 'Brunet'])[1 + i % 17] AS last) n;
CREATE INDEX customer_account_id ON customer (account_id);

CREATE TABLE address (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, customer_id bigint NOT NULL REFERENCES customer, street text NOT NULL, postcode text NOT NULL, city text NOT NULL, country char(2) NOT NULL DEFAULT 'FR');
INSERT INTO address (customer_id, street, postcode, city)
SELECT i, 1 + i % 140 || ' rue ' || (ARRAY['des Lilas', 'du Port', 'Neuve', 'des Halles', 'de la Gare', 'du Moulin'])[1 + i % 6], lpad((1000 + i * 37 % 94000)::text, 5, '0'), (ARRAY['Lyon', 'Nantes', 'Lille', 'Rennes', 'Bordeaux', 'Dijon', 'Tours'])[1 + i % 7]
FROM generate_series(1, 48210) i;

CREATE TABLE session (token text PRIMARY KEY, customer_id bigint REFERENCES customer, device jsonb NOT NULL, expires_at timestamptz NOT NULL);
INSERT INTO session SELECT md5('s' || i), 1 + i * 7 % 48210, jsonb_build_object('browser', (ARRAY['Safari', 'Chrome', 'Firefox'])[1 + i % 3], 'phone', i % 2 = 0), now() + i * interval '2 minutes' FROM generate_series(1, 21400) i;

CREATE TABLE product (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, sku text NOT NULL UNIQUE, name text NOT NULL, description text, attributes jsonb NOT NULL DEFAULT '{}', online boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL);
INSERT INTO product (sku, name, description, attributes, online, created_at)
SELECT 'CL-' || lpad(i::text, 5, '0'), thing || ' ' || (ARRAY['Aube', 'Brume', 'Cendre', 'Dune', 'Écorce', 'Falaise', 'Grès', 'Houle'])[1 + i % 8], CASE WHEN i % 7 > 0 THEN thing || ' made in small series, delivered in five days.' END, jsonb_build_object('colour', (ARRAY['ink', 'sand', 'moss', 'chalk'])[1 + i % 4], 'weight_g', 180 + i * 53 % 4200, 'materials', jsonb_build_array('oak', 'linen')), i % 23 > 0, now() - i * interval '3 hours'
FROM generate_series(1, 6480) i, LATERAL (SELECT (ARRAY['Lamp', 'Chair', 'Vase', 'Plaid', 'Table', 'Mirror', 'Shelf', 'Candle', 'Rug'])[1 + i % 9] AS thing) t;

CREATE TABLE variant (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, product_id bigint NOT NULL REFERENCES product, sku text NOT NULL UNIQUE, size text);
INSERT INTO variant (product_id, sku, size) SELECT p, 'CL-' || lpad(p::text, 5, '0') || '-' || s, (ARRAY['S', 'M', 'L'])[s] FROM generate_series(1, 6480) p, generate_series(1, 3) s;
CREATE INDEX variant_product_id ON variant (product_id);
CREATE TABLE stock (sku text PRIMARY KEY REFERENCES variant (sku), quantity int NOT NULL, updated_at timestamptz NOT NULL);
INSERT INTO stock SELECT sku, (id * 31 % 90)::int, now() - id * interval '4 minutes' FROM variant;
CREATE TABLE product_index (id bigint PRIMARY KEY REFERENCES product, name text NOT NULL, rank real NOT NULL, document tsvector NOT NULL);
INSERT INTO product_index SELECT id, name, (random())::real, to_tsvector('simple', name || ' ' || coalesce(description, '')) FROM product;
CREATE INDEX product_index_document ON product_index USING gin (document);

CREATE TABLE price_list (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL, currency char(3) NOT NULL);
INSERT INTO price_list (name, currency) VALUES ('Public', 'EUR'), ('Accounts', 'EUR'), ('Winter sale', 'EUR'), ('Switzerland', 'CHF');
CREATE TABLE price (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, product_id bigint NOT NULL REFERENCES product, list_id bigint NOT NULL REFERENCES price_list, amount int NOT NULL, valid_from timestamptz NOT NULL, note text);
INSERT INTO price (product_id, list_id, amount, valid_from) SELECT p, l, 900 + (p * 97 + v * 40) % 48000, now() - v * interval '26 days' - p * interval '1 minute' FROM generate_series(1, 6480) p, generate_series(1, 4) l, generate_series(1, 14) v;
CREATE INDEX price_product_id_list_id ON price (product_id, list_id);
CREATE INDEX price_note ON price (note);

CREATE TABLE cart_line (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, session_id text NOT NULL, sku text NOT NULL, quantity int NOT NULL, added_at timestamptz NOT NULL);
INSERT INTO cart_line (session_id, sku, quantity, added_at) SELECT md5('s' || (1 + i % 9000)), 'CL-' || lpad((1 + i * 13 % 6480)::text, 5, '0') || '-' || (1 + i % 3), 1 + i % 3, now() - i * interval '50 seconds' FROM generate_series(1, 38600) i;
CREATE INDEX cart_line_session_id ON cart_line (session_id);

CREATE TABLE "order" (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, number text NOT NULL UNIQUE, customer_id bigint NOT NULL REFERENCES customer, account_id bigint REFERENCES account, status order_status NOT NULL, total int NOT NULL, currency char(3) NOT NULL DEFAULT 'EUR', payment_id text, paid_at timestamptz, created_at timestamptz NOT NULL);
INSERT INTO "order" (number, customer_id, account_id, status, total, payment_id, paid_at, created_at)
SELECT 'CL' || (100000 + i), 1 + i * 11 % 48210, CASE WHEN i % 9 = 0 THEN 1 + i % 420 END, status, 1900 + i * 173 % 64000, CASE WHEN status NOT IN ('NEW', 'CANCELLED') THEN 'pay_' || substr(md5(i::text), 1, 16) END, CASE WHEN status NOT IN ('NEW', 'CANCELLED') THEN at + interval '40 seconds' END, at
FROM generate_series(1, 96400) i, LATERAL (SELECT now() - (96401 - i) * interval '6 minutes' AS at, (CASE WHEN i > 96390 THEN 'NEW' WHEN i % 41 = 0 THEN 'CANCELLED' WHEN i % 29 = 0 THEN 'RETURNED' WHEN i > 96100 THEN 'PAID' WHEN i > 95200 THEN 'SHIPPED' ELSE 'DELIVERED' END)::order_status AS status) o;
CREATE INDEX order_customer_id_created_at ON "order" (customer_id, created_at);
CREATE INDEX order_payment_id ON "order" (payment_id) WHERE payment_id IS NOT NULL;

CREATE TABLE order_line (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, order_id bigint NOT NULL REFERENCES "order", sku text NOT NULL REFERENCES variant (sku), quantity int NOT NULL, amount int NOT NULL);
INSERT INTO order_line (order_id, sku, quantity, amount) SELECT o, 'CL-' || lpad((1 + (o * 17 + l) % 6480)::text, 5, '0') || '-' || l, 1 + (o + l) % 3, 900 + (o * 97 + l) % 48000 FROM generate_series(1, 96400) o, generate_series(1, 3) l WHERE (o + l) % 4 > 0;
CREATE INDEX order_line_order_id ON order_line (order_id);

CREATE TABLE receipt (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, order_id bigint NOT NULL UNIQUE REFERENCES "order", file text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
INSERT INTO receipt (order_id, file, created_at) SELECT id, 'receipts/' || number || '.pdf', paid_at + interval '3 seconds' FROM "order" WHERE paid_at IS NOT NULL;
CREATE TABLE shipment (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, order_id bigint NOT NULL REFERENCES "order", carrier text NOT NULL, tracking_number text, shipped_at timestamptz, delivered_at timestamptz);
INSERT INTO shipment (order_id, carrier, tracking_number, shipped_at, delivered_at) SELECT id, 'Parcelo', 'PC' || lpad(id::text, 9, '0'), paid_at + interval '1 day', CASE WHEN status <> 'SHIPPED' THEN paid_at + interval '3 days' END FROM "order" WHERE status IN ('SHIPPED', 'DELIVERED', 'RETURNED');
CREATE INDEX shipment_order_id ON shipment (order_id);
CREATE TABLE mail (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, order_id bigint REFERENCES "order", template text NOT NULL, message_id text, sent_at timestamptz NOT NULL DEFAULT now());
INSERT INTO mail (order_id, template, message_id, sent_at) SELECT id, template, 'msg_' || substr(md5(id || template), 1, 18), created_at FROM "order", unnest(ARRAY['receipt', 'shipped']) template WHERE paid_at IS NOT NULL;
CREATE TABLE notification (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, user_id bigint NOT NULL, text text NOT NULL, read_at timestamptz, created_at timestamptz NOT NULL);
INSERT INTO notification (user_id, text, read_at, created_at) SELECT 1 + i % 48210, 'Your order CL' || (100000 + i) || ' is on its way', CASE WHEN i % 4 > 0 THEN now() END, now() - i * interval '7 minutes' FROM generate_series(1, 64000) i;
CREATE INDEX notification_unread ON notification (user_id, created_at) WHERE read_at IS NULL;
CREATE TABLE contract (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, account_id bigint NOT NULL REFERENCES account, terms jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
INSERT INTO contract (account_id, terms) SELECT i, jsonb_build_object('discount', i % 20, 'days_to_pay', 30) FROM generate_series(1, 420) i;
CREATE TABLE task (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), account_id bigint REFERENCES account, kind text NOT NULL, state task_state NOT NULL, payload jsonb NOT NULL DEFAULT '{}', attempts int NOT NULL DEFAULT 0, created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL);
INSERT INTO task (account_id, kind, state, payload, attempts, created_at, updated_at)
SELECT CASE WHEN i % 6 = 0 THEN 1 + i % 420 END, (ARRAY['receipts.email', 'receipts.render', 'parcelo.ship', 'exports.process', 'tallio.invoices.sync'])[1 + i % 5], (CASE WHEN i <= 14 THEN 'QUEUED' WHEN i <= 18 THEN 'RUNNING' WHEN i % 90 = 0 THEN 'FAILED' ELSE 'DONE' END)::task_state, jsonb_build_object('order', 196401 - i), 1 + (i % 90 = 0)::int * 4, now() - i * interval '45 seconds', now() - i * interval '45 seconds' + interval '2 seconds' FROM generate_series(1, 182000) i;
CREATE INDEX task_state_created_at ON task (state, created_at);
CREATE TABLE export (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, account_id bigint NOT NULL REFERENCES account, filter jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE conversation (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, customer_id bigint REFERENCES customer, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE message (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, conversation_id bigint NOT NULL REFERENCES conversation, text text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
ANALYZE;
