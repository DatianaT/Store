# Развёртывание магазина на VPS (для начинающих)

Это общая схема: вы подключаетесь к серверу по SSH, ставите Node.js, копируете проект, настраиваете `.env` и запускаете процесс (удобнее всего через PM2). Домен и IP у вас свои; **пароли и секреты в этот файл не копируйте** — храните только у себя.

## Важно про безопасность

- Пароль от SSH, если его уже где-то светили, лучше **сменить у провайдера** и использовать новый.
- **Не** выкладывайте `.env` и пароли в Git, в чаты и скриншоты.

## Что у вас есть (пример)

| Что | Значение |
|-----|----------|
| IP | ваш публичный адрес сервера |
| Домен | имя хоста, по которому открывают сайт |
| Логин SSH | обычно выдаёт провайдер |
| Пароль SSH | вводите только в терминале, никуда не сохраняйте в репозиторий |

Подключение с **вашего Mac** (Терминал):

```bash
ssh ЛОГИН@IP_АДРЕС
```

или

```bash
ssh ЛОГИН@ВАШ_ДОМЕН
```

При первом подключении спросят про fingerprint — напишите `yes`. Пароль при вводе **не отображается** — это нормально, вставьте и нажмите Enter.

---

## 1. Обновить систему и поставить нужные пакеты

На **Ubuntu/Debian** (часто на VPS):

```bash
sudo apt update
sudo apt upgrade -y
sudo apt install -y git build-essential
```

---

## 2. Установить Node.js (LTS)

Проверка, есть ли уже Node:

```bash
node -v
```

Если команды нет — вариант через официальный репозиторий NodeSource (пример для текущей LTS, уточните версию на [nodejs.org](https://nodejs.org)):

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs
node -v
npm -v
```

---

## 3. Положить код магазина на сервер

**Вариант A — Git** (если проект в репозитории):

```bash
cd ~
git clone URL_ВАШЕГО_РЕПОЗИТОРИЯ store
cd store
```

**Вариант B — с компьютера через `scp`** (из папки с проектом на Mac):

```bash
scp -r /путь/к/Store ЛОГИН@IP:~/
```

Потом на сервере: `cd ~/Store` (или как назвали папку).

---

## 4. Зависимости и база

```bash
cd ~/store   # или ~/Store — как у вас папка называется
npm ci --omit=dev
```

Создайте `.env` на сервере (можно через `nano .env`):

```bash
cp .env.example .env
nano .env
```

Заполните как минимум:

- `SESSION_SECRET` — длинная случайная строка, например: `openssl rand -hex 32`
- `TRUST_PROXY=1` — если сайт открывается через nginx/балансировщик по HTTPS
- `PORT=3000` — или другой свободный порт

Применить миграции SQLite:

```bash
npm run migrate
```

Папка `data/` с `store.db` создастся сама; у процесса должны быть права на запись.

---

## 5. Проверка вручную

```bash
NODE_ENV=production npm start
```

Проверку делайте **на том же сервере**, где запущен Node (в **втором** окне SSH к серверу).  
**Не** с Mac: `127.0.0.1` на вашем компьютере — это ваш Mac, а не VPS.

```bash
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3000/
```

Ожидается `200` (или `301`/`302`, если настроен редирект). Остановка теста: в первом терминале `Ctrl+C`.

Если выводится **`000`** — curl **не достучался** до порта (нет слушающего процесса или другой порт):

1. В первом терминале есть строка вроде `Store app listening on http://localhost:3000`? Если процесс сразу упал — смотрите текст ошибки (`npm start` без фона).
2. Порт совпадает с `.env`: `grep PORT .env` и с тем, что в `curl`.
3. На сервере: `ss -tlnp | grep 3000` или `lsof -i :3000` — виден ли `node`.
4. Полная диагностика соединения: `curl -v http://127.0.0.1:3000/` (в конце будет причина, например *Connection refused*).

---

## 6. Запуск в фоне через PM2

```bash
sudo npm install -g pm2
cd ~/store
pm2 start src/server.js --name mushroom-store
pm2 save
pm2 startup
```

Последняя команда выведет инструкцию с `sudo` — выполните её один раз, чтобы PM2 поднимался после перезагрузки сервера.

Полезно:

```bash
pm2 logs mushroom-store
pm2 restart mushroom-store
```

---

## 7. Веб-сервер (nginx) и домен

Если провайдер **не** выдаёт готовый HTTPS-прокси, часто ставят nginx перед Node:

```bash
sudo apt install -y nginx
```

Пример фрагмента сайта в `/etc/nginx/sites-available/store` (замените `server_name` на ваш домен):

```nginx
server {
    listen 80;
    server_name ВАШ_ДОМЕН;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Активация:

```bash
sudo ln -s /etc/nginx/sites-available/store /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
```

Тогда в `.env` обязательно **`TRUST_PROXY=1`**.

HTTPS: часто ставят **Certbot** (`certbot --nginx`), если домен указывает на этот сервер и порт 80 открыт.

У **ai-arena / dats.host** иногда TLS и прокси уже на стороне платформы — тогда достаточно слушать `PORT` и включить `TRUST_PROXY=1`; уточните в документации выделенного хоста.

---

## 8. Файрвол (если используете `ufw`)

```bash
sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full'
sudo ufw enable
sudo ufw status
```

Не открывайте порт приложения (3000) наружу, если доступ идёт только через nginx.

---

## Краткий чеклист

1. `ssh` на сервер  
2. Node.js + `git`  
3. Клонировать/скопировать проект  
4. `npm ci --omit=dev`  
5. `.env` из `.env.example`, сильный `SESSION_SECRET`, при прокси — `TRUST_PROXY=1`  
6. `npm run migrate`  
7. `pm2 start` + `pm2 save` + `pm2 startup`  
8. nginx (или схема провайдера) + при необходимости HTTPS  

Если на каком-то шаге появится текст ошибки — сохраните его и спросите с формулировкой «на шаге N выдало: …».
