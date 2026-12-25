<p align="center">
  <img src="public/repaircrm-logo.png" width="600" alt="logo" />
</p>

<p align="center">
  <strong>Мова:</strong>
  <a href="README.md">English</a> |
  <a href="README-RU.md">Русский</a> |
  <a href="README-UA.md">Українська</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/-TypeScript-3178C6?logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/-React-61DAFB?logo=react&logoColor=white" alt="React" />
  <img src="https://img.shields.io/badge/-Next.js-000000?logo=nextdotjs&logoColor=white" alt="Nextjs" />
  <img src="https://img.shields.io/badge/-Supabase-3FCF8E?logo=supabase&logoColor=white" alt="Supabase" />
  <img src="https://img.shields.io/badge/-BetterAuth-FFFFFF?logo=betterauth&logoColor=white" alt="Betterauth" />
  <img src="https://img.shields.io/badge/-TanStack-ECE8D1?logo=tanstack&logoColor=white" alt="TanStack" />
  <img src="https://img.shields.io/badge/-Caddy-1F88C0?logo=caddy&logoColor=white" alt="Caddy" />
</p>

CRM з відкритим кодом для малих сервісних центрів. Що розширюється за допомогою [плагінів](https://github.com/korenb1/repaircrm-plugins).

## Мінімальні системні вимоги

VPS або особистий сервер: Debian/Ubuntu linux останніх версій (протестовано на 26.04 LTS), 2 vCPU ядра, 4 GB ОЗУ. Зареєстрований домен (платний чи безкоштовний).

## Встановлення

Зайдіть у вашу адмін панель домену і додайте наступні DNS записи:

| Name | TTL | Type | Data |
|-------|-------|-------|------------|
| app | 14400 | A | IP вашого сервера |
| db | 14400 | A | IP вашого сервера |
| @ | 14400 | A | IP вашого сервера |
| mail | 14400 | A | IP вашого сервера |
| www | 14400 | A | IP вашого сервера |
| ftp | 14400 | CNAME | ваш домен з точкою (наприклад yourdomain.com.) |
| obs | 14400 | CNAME | ваш домен з точкою (наприклад yourdomain.com.) |

Опціональні записи якщо ви хочете встановити девелоперську версію для бета тестів також:

| Name | TTL | Type | Data |
|-------|-------|-------|------------|
| testapp | 14400 | A | IP вашого сервера |
| db-staging | 14400 | A | IP вашого сервера |

Зареєструйтесь на [tiny.cloud](https://tiny.cloud) і отримайте ваш API ключ для роботи текстового редактора TinyMCE (потрібен для генерації шаблонів документів). Після реєстрації зайдіть на сторінку Integrate TinyMCE і скопіюйте ваш API ключ, потім зайдіть на сторінку Approwed domains і додайте ваш домен.

Залогіньтесь на ваш тільки що створений VPS або локальний сервер і запустіть інсталлер:

```text
bash <(curl -fsSL https://raw.githubusercontent.com/korenb1/repaircrm/refs/heads/main/deploy/install.sh)
```

або якщо ви хочете встановити стабільну і девелопер версію для бета тестів:

```text
bash <(curl -fsSL https://raw.githubusercontent.com/korenb1/repaircrm/refs/heads/main/deploy/install.sh) with-staging
```

В інсталлері введіть ім'я домену (наприклад yourdomain.com), валідну email адресу і пароль для створення акаунту, і TinyMCE API ключ. 

Зайдіть на ваш CRM піддомен (наприклад app.yourdomain.com) і залогіньтесь за допомогою тільки що створених реквізитів для входу.

## Оновлення

Якщо нова версія доступна на main гілці, банер з пропозицією оновитись з'явиться зверху сторінки. Натисніть кнопку Оновити і нова версія буде задеплоєна на протязі декількох хвилин.

| Оточення | Слідує | Застосовується через |
|---|---|---|
| staging | `develop` гілка цього репозиторія | автодеплой, в межах ~1 хвилини; кожний пуш в `develop` редеплоїть встановлений додаток |
| prod | тег релізу `<key>-v<version>` | вбудований механізм оновлення (знімок БД, автоматичне відновлення в разі помилок) |

Prod ніколи не встановлює комміт без тега. Оновлення з'являються в банері оновлень тільки коли з'явився новий релізний тег, з чейнжлогом цього тега.