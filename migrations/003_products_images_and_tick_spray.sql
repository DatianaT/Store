-- Add optional image path to products and seed tick spray.

ALTER TABLE products ADD COLUMN image_path TEXT;

UPDATE products SET image_path = '/products/нож.webp' WHERE sku = 'KNIFE-01';
UPDATE products SET image_path = '/products/ведро.webp' WHERE sku = 'BUCKET-10L';
UPDATE products SET image_path = '/products/дождевик.jpeg' WHERE sku = 'RAINCOAT-01';
UPDATE products SET image_path = '/products/карзина.jpeg' WHERE sku = 'BASKET-01';
UPDATE products SET image_path = '/products/сапоги.jpeg' WHERE sku = 'BOOTS-01';

INSERT INTO products (sku, name, description, price, stock_qty, is_active, image_path)
VALUES (
  'TICK-SPRAY-01',
  'Спрей от клещей защитный',
  'Эффективный репеллент для защиты от клещей и других насекомых во время походов в лес. Обеспечивает длительное действие и подходит для нанесения на одежду и открытые участки кожи. Незаменим для безопасного сбора грибов в сезон активности клещей.',
  999,
  25,
  1,
  '/products/спрей против клещей.png'
);

