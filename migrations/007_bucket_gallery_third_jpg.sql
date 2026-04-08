-- Третий кадр ведра: .webp заменён на .jpg (файл public/products/bucket-10l-3.jpg).

UPDATE products SET
  image_gallery = '["/products/bucket-10l-1.jpg","/products/bucket-10l-2.webp","/products/bucket-10l-3.jpg"]'
WHERE sku = 'BUCKET-10L';
