<p align="center">
  <img src="public/repaircrm-logo.png" width="600" alt="logo" />
</p>

<p align="center">
  <strong>Язык:</strong>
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

CRM с открытым кодом для малых сервисных центров. Расширяемая с помощью [плагинов](https://github.com/korenb1/repaircrm-plugins).

## Минимальные системные требования

VPS или личный сервер: Debian/Ubuntu linux последних версий (протестировано на 26.04 LTS), 2 vCPU ядра, 4 GB ОЗУ. Зарегистрированный домен (платный или бесплатный).

## Установка

Зайдите в вашу админ панель домена и добавате следующие DNS записи:

| Name | TTL | Type | Data |
|-------|-------|-------|------------|
| app | 14400 | A | IP вашего сервера |
| db | 14400 | A | IP вашего сервера |
| @ | 14400 | A | IP вашего сервера |
| mail | 14400 | A | IP вашего сервера |
| www | 14400 | A | IP вашего сервера |
| ftp | 14400 | CNAME | ваш домен с точкой (например yourdomain.com.) |
| obs | 14400 | CNAME | ваш домен с точкой (например yourdomain.com.) |

Опциональные записи если вы хотите установить девелоперскую версию для бета тестов тоже:

| Name | TTL | Type | Data |
|-------|-------|-------|------------|
| testapp | 14400 | A | IP вашего сервера |
| db-staging | 14400 | A | IP вашего сервера |

Зарегистрируйтесь на [tiny.cloud](https://tiny.cloud) и получите ваш API ключ для работы текстового редактора TinyMCE (нужен для генерации шаблонов документов). После регистрации зайдите на страницу Integrate TinyMCE и скопируйте ваш API ключ, потом зайдите на страницу Approwed domains и добавьте ваш домен.

Залогиньтесь на ваш только что созданный VPS или локальный сервер и запустите инсталлер:

```text
bash <(curl -fsSL https://raw.githubusercontent.com/korenb1/repaircrm/refs/heads/main/deploy/install.sh)
```

или если вы хотите установить стабильную и девелопер версию для бета тестов:

```text
bash <(curl -fsSL https://raw.githubusercontent.com/korenb1/repaircrm/refs/heads/main/deploy/install.sh) with-staging
```

В инсталлере введите имя домена (например yourdomain.com), валидный email адрес и пароль для создания аккаунта, и TinyMCE API ключ. 

Зайдите на ваш поддомен CRM (например app.yourdomain.com) и залогиньтесь с помощью только что созданных реквизитов для входа.

## Обновление

Если новая версия доступна на main ветке, баннер с предложением обновиться появится сверху страницы. Нажмите кнопку Обновить и новая версия будет задеплоена в течение нескольких минут.

| Окружение | Следует | Применяется через |
|---|---|---|
| staging | `develop` ветка этого репозитория | автодеплой, в пределах ~1 минуты; каждый пуш в `develop` редеплоит установленное приложение |
| prod | тег релиза `<key>-v<version>` | встроенный механизм обновления (снимок БД, автоматическое восстановление в случае ошибок) |

Prod никогда не устанавливает коммит без тега. Обновления появляются в баннере обновлений только когда появился новый релизный тег, с чейнжлогом этого тега.