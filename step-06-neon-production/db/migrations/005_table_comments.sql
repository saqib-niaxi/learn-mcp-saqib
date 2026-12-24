-- Descriptions stored in the database itself. describe_schema shows them to the model.
COMMENT ON TABLE customers IS 'One row per customer, with the city they are in today.';
COMMENT ON TABLE categories IS 'One row per product category, so a name is written once.';
COMMENT ON TABLE products IS 'One row per product. list_price is the price today.';
COMMENT ON TABLE orders IS 'One row per order: who bought, and when.';
COMMENT ON TABLE order_items IS 'One row per product in an order. unit_price is the price on the day of sale, copied on purpose.';
COMMENT ON TABLE staging.flat_sales IS 'The original spreadsheet, kept as it arrived to compare with the clean tables.';
