-- Second normal form (2NF): every column depends on the WHOLE key, not part of it.
-- The key is (order_no, product_name), inside a company. What breaks the rule:
--   order_date and customer_name, customer_email, customer_city depend on the order alone;
--   category depends on the product alone.
-- Only quantity and unit_price need both, so only they stay on the line.
CREATE TABLE staging.orders_2nf (
	org_id text NOT NULL,
	order_no text NOT NULL,
	order_date date NOT NULL,
	customer_name text NOT NULL,
	customer_email text NOT NULL,
	customer_city text NOT NULL,
	PRIMARY KEY (org_id, order_no)
);

CREATE TABLE staging.products_2nf (
	org_id text NOT NULL,
	product_name text NOT NULL,
	category text NOT NULL,
	list_price numeric(12, 2) NOT NULL,  -- today's price, taken from the product's latest sale
	PRIMARY KEY (org_id, product_name)
);

CREATE TABLE staging.order_items_2nf (
	org_id text NOT NULL,
	order_no text NOT NULL,
	product_name text NOT NULL,
	quantity integer NOT NULL,
	unit_price numeric(12, 2) NOT NULL,
	PRIMARY KEY (org_id, order_no, product_name)
);

-- DISTINCT collapses the repeats. If one order had two dates or two customers, two rows would
-- remain and the primary key would stop the migration, instead of the difference being hidden.
INSERT INTO staging.orders_2nf
SELECT DISTINCT org_id, order_no, order_date, customer_name, customer_email, customer_city
FROM staging.sales_1nf;

-- DISTINCT ON keeps the first row per product, and the ORDER BY makes that the newest sale.
INSERT INTO staging.products_2nf
SELECT DISTINCT ON (org_id, product_name) org_id, product_name, category, unit_price
FROM staging.sales_1nf
ORDER BY org_id, product_name, order_date DESC, order_no DESC;

INSERT INTO staging.order_items_2nf
SELECT org_id, order_no, product_name, quantity, unit_price
FROM staging.sales_1nf;
