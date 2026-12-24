-- What create_order and list_orders need.

-- Who recorded the order: the user ID from the verified token. Empty for orders loaded from the spreadsheet.
ALTER TABLE orders ADD COLUMN created_by text;

-- list_orders reads the newest orders first and continues after the last one it returned. This
-- index holds them in exactly that order, so page 100 costs the same as page 1.
CREATE INDEX orders_newest_first ON orders (org_id, order_date DESC, order_id DESC);
DROP INDEX orders_by_date;  -- the new index does its job too
