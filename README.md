# SculkWard Telegram Moderation Bot

Бесплатный (без банковской карты и без VPS) Telegram-бот v1.1.0 для автоматической модерации групп, супергрупп, тем (форум-чатов) и комментариев каналов через [SculkWard API](https://sculkward.com/api).

Zero-dependency Telegram moderation bot v1.1.0 for groups, supergroups, forum topics, and channel comments deployable on Cloudflare Workers or Vercel free tier.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2Fsculkward%2Ftelegram-bot)
[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fsculkward%2Ftelegram-bot&env=TELEGRAM_BOT_TOKEN%2CSCULKWARD_API_KEY&envDescription=TELEGRAM_BOT_TOKEN+from+%40BotFather+and+SCULKWARD_API_KEY+(sk_live_...)+from+sculkward.com%2Fpanel%2Fkeys&envLink=https%3A%2F%2Fsculkward.com%2Fpanel%2Fkeys&project-name=sculkward-telegram-bot&repository-name=sculkward-telegram-bot)

## Возможности / Highlights

- **Группы, форумы и комментарии каналов:** бот корректно отвечает внутри нужного топика (`message_thread_id`) или ветки комментариев (`reply_parameters`), не трогает посты привязанного канала и ручные ответы владельца от лица канала (`linked_chat_id`).
- **Защита от спама от имени чужих каналов:** сообщения через `Channel_Bot` от сторонних каналов проверяются и в режиме `delete_mute` блокируются через `banChatSenderChat`.
- **Устойчивость к обходам:** проверяются подписи к медиа, скрытые ссылки (`text_link`), превью ссылок (`link_preview_options.url`), цитаты (`quote.text`), опросы (`poll`) и сообщения вида `/buy scam`, которые не являются админ-командами.
- **Оптимизация и защита:** анти-рейд кэш вердиктов на 60 сек, дедупликация `update_id` и неизменённых правок, LRU-кэш админов и `getChat`, ограничение размера тела запросов (256 KiB / 16 KiB), строгие заголовки безопасности и редактирование секретов в логах/ошибках.

## Быстрый старт (RU)

1. Создайте бота в `@BotFather` (`/newbot`) и сохраните `TELEGRAM_BOT_TOKEN`.
2. Выпустите API-ключ `sk_live_` в личном кабинете: <https://sculkward.com/panel/keys>.
3. Нажмите **Deploy to Cloudflare** (до 100 000 req/день, рекомендуется) или **Deploy with Vercel** выше — платформа сама склонирует шаблон в ваш GitHub и попросит задать `TELEGRAM_BOT_TOKEN` и `SCULKWARD_API_KEY`.
   - Без GitHub: создайте воркер вручную в браузере Cloudflare Workers и вставьте `src/index.js`.
4. После деплоя откройте адрес бота (`https://<worker>.workers.dev/` или `https://<project>.vercel.app/`) в браузере, подтвердите `TELEGRAM_BOT_TOKEN` и нажмите **Подключить вебхук и команды**.
5. Добавьте бота в группу или чат комментариев канала с правами **Удаление сообщений** (и **Блокировка участников**, если включён режим `delete_mute`).

## Quick Start (EN)

1. Create a bot via `@BotFather` (`/newbot`) and copy `TELEGRAM_BOT_TOKEN`.
2. Create an `sk_live_` API key at <https://sculkward.com/panel/keys>.
3. Click **Deploy to Cloudflare** (up to 100k req/day, recommended) or **Deploy with Vercel** above — the platform clones this template to your GitHub and prompts for `TELEGRAM_BOT_TOKEN` and `SCULKWARD_API_KEY`.
   - Without GitHub: paste `src/index.js` directly into a new Worker in the Cloudflare dashboard.
4. Open `https://<worker>.workers.dev/` (or `https://<project>.vercel.app/`) in your browser, confirm `TELEGRAM_BOT_TOKEN`, and click **Connect webhook & commands**.
5. Add the bot to your group or channel discussion chat with **Delete messages** permission (plus **Restrict members** for `delete_mute`).

## Команды бота / Bot Commands

- `/sw_status` — статус SculkWard API и проверка прав бота в чате (в группах — только для админов)
- `/sw_test <текст>` — проверить сообщение без удаления и мута (в группах — только для админов)
- `/sw_id` — показать ID текущего чата (для `ADMIN_LOG_CHAT_ID` и `ALLOWED_CHAT_IDS`)
- `/sw_help` — список команд

## Секреты и переменные / Secrets & Variables

| Переменная / Name | Тип / Kind | По умолчанию / Default | Описание / Description |
| --- | --- | --- | --- |
| `TELEGRAM_BOT_TOKEN` | Secret / Env | — | Токен бота от `@BotFather` |
| `SCULKWARD_API_KEY` | Secret / Env | — | Ключ API SculkWard (`sk_live_...`) |
| `WEBHOOK_SECRET` | Secret (opt.) | auto SHA-256 | Секрет для заголовка `X-Telegram-Bot-Api-Secret-Token` |
| `ALLOWED_CHAT_IDS` | Var (opt.) | `""` | Список ID чатов через запятую; если задан, бот работает только в них (защита квоты) |
| `SCULKWARD_API_URL` | Var | `https://sculkward.com` | Базовый URL SculkWard API |
| `MODERATION_ACTION` | Var | `delete_warn` | `delete_warn`, `delete`, `delete_mute`, `log_only` |
| `CHECK_HARM` | Var | `true` | Проверять 13 категорий угроз |
| `USE_SERVER_FLAGS` | Var | `true` | Учитывать откалиброванные флаги `categories.*` и `flagged` |
| `HARM_THRESHOLD` | Var | `0.6` | Порог срабатывания по `category_scores` (`0.10`–`0.99`) |
| `CHECK_ADS` | Var | `true` | Проверять рекламу и спам (`ad.score`) |
| `AD_THRESHOLD` | Var | `0.7` | Порог рекламы (`0.10`–`0.99`) |
| `MUTE_DURATION_SEC` | Var | `3600` | Длительность мута в секундах (`0` = навсегда) |
| `WARN_AUTO_DELETE_SEC` | Var | `15` | Автоудаление предупреждения через N сек (`0` = не удалять) |
| `IGNORE_ADMINS` | Var | `true` | Не модерировать администраторов и создателя чата |
| `MODERATE_EDITED` | Var | `true` | Проверять отредактированные сообщения |
| `MODERATE_CAPTIONS` | Var | `true` | Проверять подписи к фото, видео и файлам |
| `MODERATE_CHANNEL_COMMENTS` | Var | `true` | Модерировать комментарии под постами каналов |
| `ADMIN_LOG_CHAT_ID` | Var | `""` | ID админ-чата для отчётов о срабатываниях |
| `BOT_LANG` | Var | `ru` | Язык уведомлений и страницы настройки (`ru` / `en`) |
| `MIN_TEXT_LENGTH` | Var | `2` | Минимальная длина текста для отправки на проверку |

## Эндпоинты / Endpoints

- `GET /` — страница статуса и подключения вебхука в 1 клик (с жёстким CSP и `Referrer-Policy: no-referrer`)
- `POST /setup` — подключение/отключение вебхука и регистрация команд (проверяет `TELEGRAM_BOT_TOKEN` в постоянное время)
- `POST /webhook` — обработчик Telegram Bot API webhook (защищён `X-Telegram-Bot-Api-Secret-Token`, лимит 256 KiB)
- `GET /health`, `HEAD /health` — проверка готовности без раскрытия секретов
