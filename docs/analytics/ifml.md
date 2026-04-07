# IFML-like модель взаимодействия

## View Containers
- `PublicArea`
- `AuthArea`
- `CheckoutArea`
- `ProfileArea`
- `OrdersArea`

## Views и события

### PublicArea
- `CatalogView`
  - Event: `openProduct(productId)` -> `ProductView`
  - Event: `addToCart(productId, qty)` -> `CartView`
- `ProductView`
  - Event: `addToCart(productId, qty)` -> `CartView`

### AuthArea
- `LoginView`
  - Event: `submitLogin` -> return to previous protected target
- `RegisterView`
  - Event: `submitRegister` -> `ProfileArea`
- `ResetPasswordView`
  - Event: `submitReset` -> `LoginView`

### CheckoutArea
- `CartView`
  - Event: `updateLineQuantity(productId, qty)` -> пересчёт суммы и сохранение корзины
  - Event: `startCheckout` -> guard(authenticated) -> `AddressSelectionView`
- `AddressSelectionView`
  - Event: `confirmAddress` -> `PaymentView`
- `PaymentView`
  - Event: `pay` -> `OrderResultView`
- `OrderResultView`
  - Event: `openOrderDetails(orderId)` -> `OrdersArea.OrderDetailsView`

### ProfileArea
- `AddressBookView`
  - Event: `createAddress`, `updateAddress`, `deleteAddress`, `setDefault`

### OrdersArea
- `OrdersListView`
  - Event: `openOrder(orderId)` -> `OrderDetailsView`
- `OrderDetailsView`
  - Event: `retryPayment` -> `CheckoutArea.PaymentView`

## Guards / Constraints
- Все экраны профиля, checkout и заказов требуют авторизации.
- Любой `orderId` должен быть проверен на принадлежность текущему пользователю.
