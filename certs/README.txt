HTTPS для локальной разработки
==============================

1) Один раз сгенерировать самоподписанный сертификат (нужен OpenSSL):

   npm run gencerts

   Появятся файлы (не коммитьте их в git):
   - localhost-key.pem
   - localhost-cert.pem

2) Запуск с TLS:

   npm run dev:https

   Откройте в браузере: https://localhost:3000
   (появится предупреждение о сертификате — для dev это ожидаемо.)

Продакшен за nginx / облаком
============================

- TLS обычно завершает прокси. Node слушает HTTP за ним.
- Задайте TRUST_PROXY=1 — тогда cookie Secure и req.secure работают по X-Forwarded-Proto.
- Не ставьте TRUST_PROXY=1 в .env на локальной машине без nginx — иначе раньше ломался http://localhost (редиректы). Сейчас Helmet не зависит от TRUST_PROXY; переменная только для Express.
- Пример: proxy_set_header X-Forwarded-Proto $scheme;

TLS прямо в Node
================

- Укажите пути к боевым сертификатам:

  HTTPS_KEY_PATH=/path/privkey.pem HTTPS_CERT_PATH=/path/fullchain.pem PORT=443 npm start

- Опционально редирект с «голого» HTTP на другом порту (например 80 → HTTPS на PORT):

  HTTPS_REDIRECT_PORT=80

  (работает только если основной сервер поднят с useTls)
