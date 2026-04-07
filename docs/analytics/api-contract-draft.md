# Черновик контракта API (под MVP)

Ниже — пример REST-контракта, который напрямую поддерживает артефакты `user-stories`, `acceptance-criteria`, `data-model` и `ifml`.

## Общие правила
- Все ответы ошибок: JSON вида
  - `code` (machine-readable)
  - `message` (человеческое)
  - `details` (опционально: поле/валидация)
- Авторизованный запрос: `Authorization: Bearer <token>` (или cookie session).
- `orderId`/`addressId`: всегда проверяются на принадлежность текущему пользователю.
- Для checkout/оплаты используется `idempotency_key` (чтобы ретраи не создали дубликаты).

## Auth

### POST `/api/auth/register`
Тело:
- `email`
- `password`
Ответ:
- `userId`

### POST `/api/auth/login`
Тело:
- `email`
- `password`
Ответ:
- `accessToken`

### POST `/api/auth/password-reset/request`
Тело:
- `email`
Ответ:
- `ok: true`

### POST `/api/auth/password-reset/confirm`
Тело:
- `token` (одноразовый)
- `newPassword`
Ответ:
- `ok: true`

## Catalog (public)

### GET `/api/products?limit=&offset=&search=`
Параметры:
- `limit`, `offset` (pagination)
Ответ:
- `items[]` (id, name, price, thumbnail, shortDescription, inStock)

### GET `/api/products/:productId`
Ответ:
- `product` (id, sku, name, description, price, stockQty, isActive)

## Cart (authenticated)

### GET `/api/cart`
Ответ:
- `items[]` (productId, name, unitPriceSnapshot, quantity, lineTotal)

### POST `/api/cart/items`
Тело:
- `productId`
- `quantity`
Правила:
- quantity >= 1
- если товар неактивен/нет в наличии — ошибка с понятным сообщением
Ответ:
- обновленная корзина

### PATCH `/api/cart/items/:productId`
Тело:
- `quantity`
Ответ:
- обновленная корзина

### DELETE `/api/cart/items/:productId`
Ответ:
- обновленная корзина

## Checkout / Orders

### POST `/api/orders`
Назначение: “зафиксировать” корзину как заказ и создать платежную попытку (PENDING_PAYMENT).

Тело:
- `addressId` (или объект адреса, если без адресной книги)
- `contact` (минимум: имя/телефон/email — по требованиям задания)
- `idempotency_key` (для защиты от повторной отправки)

Ответ:
- `order` (id, orderNumber, status, totalAmount, createdAt)

### GET `/api/orders`
Только для текущего пользователя.
Ответ:
- `orders[]` (id, orderNumber, totalAmount, status, createdAt)

### GET `/api/orders/:orderId`
Только владелец заказа.
Ответ:
- `order` + `items[]` (productNameSnapshot, unitPriceSnapshot, quantity, lineTotal)

### POST `/api/orders/:orderId/pay`
Тело:
- `paymentMethod: "CARD_SIM"`
- `idempotency_key`

Ответ:
- `payment` (status, transactionRef)
- обновленный `order.status`

## Addresses (authenticated)

### GET `/api/addresses`
Ответ:
- `addresses[]` (id, formatted, isDefault)

### POST `/api/addresses`
Тело:
- `country`, `city`, `street`, `house`, `apartment`, `postalCode`
- `isDefault` (опционально)
Ответ:
- созданный `address`

### PATCH `/api/addresses/:addressId`
Ответ:
- обновленный `address`

### DELETE `/api/addresses/:addressId`
Ответ:
- `ok: true`

## Транзакционные гарантии (что явно проговариваем в контракте)
- На этапе `POST /api/orders`:
  - резерв/проверка остатков (или хотя бы validation stock_qty)
  - создание `order_items` как snapshot цен/названий
- На этапе `POST /api/orders/:orderId/pay`:
  - идемпотентность через `idempotency_key`
  - запрет перехода `PAID` -> снова `SUCCESS` в повторных попытках

## Пример error-code перечня (минимум)
- `AUTH_INVALID_CREDENTIALS`
- `AUTH_EMAIL_ALREADY_EXISTS`
- `VALIDATION_ERROR`
- `PRODUCT_OUT_OF_STOCK`
- `CART_EMPTY`
- `ORDER_NOT_FOUND`
- `ORDER_NOT_OWNED`
- `PAYMENT_FAILED`
- `IDEMPOTENCY_CONFLICT`
