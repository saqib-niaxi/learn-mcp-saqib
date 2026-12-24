-- First normal form (1NF): one value per cell, and no lists.
-- What breaks it: product_name, category, unit_price and quantity in the rows that hold several
-- products, such as 'Sugar 1kg; Mineral Water 12-pack'.
CREATE TABLE staging.sales_1nf (
	org_id text NOT NULL,
	order_no text NOT NULL,
	order_date date NOT NULL,
	customer_name text NOT NULL,
	customer_email text NOT NULL,
	customer_city text NOT NULL,
	product_name text NOT NULL,
	category text NOT NULL,
	unit_price numeric(12, 2) NOT NULL,  -- a real number now, because each cell holds one price
	quantity integer NOT NULL,
	-- An order has several rows, so it takes the order AND the product to name one row.
	PRIMARY KEY (org_id, order_no, product_name)
);

-- unnest turns the lists into rows, keeping the first name with the first price, and so on.
-- If one list is shorter than the others, its missing value is NULL and NOT NULL stops the migration.
INSERT INTO staging.sales_1nf
SELECT f.org_id, f.order_no, f.order_date, f.customer_name, f.customer_email, f.customer_city,
	trim(item.product_name), trim(item.category), trim(item.unit_price)::numeric, trim(item.quantity)::integer
FROM staging.flat_sales AS f
CROSS JOIN LATERAL unnest(
	string_to_array(f.product_name, ';'),
	string_to_array(f.category, ';'),
	string_to_array(f.unit_price, ';'),
	string_to_array(f.quantity, ';')
) AS item (product_name, category, unit_price, quantity);
