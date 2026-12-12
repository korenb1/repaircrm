# RepairCRM - CRM for small service centers

<p align="center">
  <strong>Language:</strong>
  <a href="README.md">English</a> |
  <a href="README-RU.md">Русский</a> |
  <a href="README-UA.md">Українська</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/-TypeScript-3178C6?logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/-Node.js-#5FA04E?logo=nodedotjs&logoColor=white" alt="Nodejs" />
  <img src="https://img.shields.io/badge/-Ract-61DAFB?logo=react&logoColor=white" alt="React" />
  <img src="https://img.shields.io/badge/-Next.js-000000?logo=nextdotjs&logoColor=white" alt="Nextjs" />
  <img src="https://img.shields.io/badge/-Supabase-3FCF8E?logo=supabase&logoColor=white" alt="Supabase" />
  <img src="https://img.shields.io/badge/-BetterAuth-FFFFFF?logo=betterauth&logoColor=white" alt="Betterauth" />
  <img src="https://img.shields.io/badge/-TanStack-ECE8D1?logo=tanstack&logoColor=white" alt="TanStack" />
  <img src="https://img.shields.io/badge/-Caddy-1F88C0?logo=caddy&logoColor=white" alt="Caddy" />
</p>

Open sorce CRM for small service centers. Expandable with [plugins](https://github.com/korenb1/repaircrm-plugins).

## Minimal system requirements

VPS or own server: Debian/Ubuntu latest linux (tested on 26.04 LTS), 2 vCPU cores, 4 GB RAM. Registered domain (paid or free).

## Install

Go to your domain admin panel and add next DNS records:

```text
| Name | TTL | Type | Data |
|-------|-------|-------|------------|
| app | 14400 | A | IP of your server |
| db | 14400 | A | IP of your server |
| @ | 14400 | A | IP of your server |
| mail | 14400 | A | IP of your server |
| www | 14400 | A | IP of your server |
| ftp | 14400 | CNAME | your domain with dot (e.g. yourdomain.com.) |
| obs | 14400 | CNAME | your domain with dot (e.g. yourdomain.com.) |
```

Optional records if you want to install developer version for beta tests too:

```text
| Name | TTL | Type | Data |
|-------|-------|-------|------------|
| testapp | 14400 | A | IP of your server |
| db-staging | 14400 | A | IP of your server |
```

Register on tiny.cloud and get your API key for TinyMCE text redactor to work (needed to generate document templates). After registration go to the Integrate TinyMCE page and copy your API key, then go to Approwed domains page and add your domain.

Login to your newly created VPS or local server and execute installer:

```text
bash <(curl -fsSL https://raw.githubusercontent.com/korenb1/repaircrm/refs/heads/main/deploy/install.sh)

```
or if you want to install stable and developer version for beta tests:

```text
bash <(curl -fsSL https://raw.githubusercontent.com/korenb1/repaircrm/refs/heads/main/deploy/install.sh) with-staging
```

In the installer enter a domain name (e.g. yourdomain.com), valid email address and password for the account creation, and TinyMCE API key. 

Go to your domain and login with newly created credentials.