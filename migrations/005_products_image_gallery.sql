-- Галереи изображений и обложки в ASCII-путях (public/products).

ALTER TABLE products ADD COLUMN image_gallery TEXT;

UPDATE products SET
  image_path = '/products/knife-01-1.jpg',
  image_gallery = '["/products/knife-01-1.jpg","/products/knife-01-2.jpg","/products/knife-01-3.jpg","/products/knife-01-4.jpg"]'
WHERE sku = 'KNIFE-01';

UPDATE products SET
  image_path = '/products/bucket-10l-1.jpg',
  image_gallery = '["/products/bucket-10l-1.jpg","/products/bucket-10l-2.webp","/products/bucket-10l-3.webp"]'
WHERE sku = 'BUCKET-10L';

UPDATE products SET
  image_path = '/products/raincoat-01-1.jpg',
  image_gallery = '["/products/raincoat-01-1.jpg","/products/raincoat-01-2.jpg","/products/raincoat-01-3.jpg","/products/raincoat-01-4.jpg","/products/raincoat-01-5.jpeg"]'
WHERE sku = 'RAINCOAT-01';

UPDATE products SET
  image_path = '/products/basket-01-1.jpg',
  image_gallery = '["/products/basket-01-1.jpg","/products/basket-01-2.jpg","/products/basket-01-3.jpg","/products/basket-01-4.jpeg"]'
WHERE sku = 'BASKET-01';

UPDATE products SET
  image_path = '/products/boots-01-1.jpg',
  image_gallery = '["/products/boots-01-1.jpg","/products/boots-01-2.jpg","/products/boots-01-3.jpg","/products/boots-01-4.jpeg"]'
WHERE sku = 'BOOTS-01';

UPDATE products SET
  image_path = '/products/tick-01-1.jpg',
  image_gallery = '["/products/tick-01-1.jpg","/products/tick-01-2.jpg","/products/tick-01-3.jpg","/products/tick-01-4.jpg","/products/tick-01-5.png"]'
WHERE sku = 'TICK-SPRAY-01';
