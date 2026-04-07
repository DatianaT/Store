-- Контакты на заказе (AC-07) и ключ идемпотентности оплаты (api-contract-draft)
ALTER TABLE orders ADD COLUMN contact_name TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN contact_phone TEXT NOT NULL DEFAULT '';

ALTER TABLE payments ADD COLUMN idempotency_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_order_pay_idem ON payments (order_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
