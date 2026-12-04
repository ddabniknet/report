# Настройка на системата за сигнали – стъпка по стъпка

## Текущо състояние (4.12.2026)

| Стъпка | Състояние |
|--------|-----------|
| GitHub Pages, report.ddabnik.net | ✅ публикуван (HTTPS чака DNS промяна в Cloudflare: записът `report` да е „DNS only“) |
| SharePoint сайт `https://bulmaileu.sharepoint.com/sites/signali`: „Сигнали“, „Снимки на сигнали“, **„Потребители“** | ✅ създадени със скриптове |
| Достъп на кода до SharePoint (Sites.Selected, **сертификат**) | ✅ тествано |
| Регистрация и вход с имейл и парола (профилите са в списъка „Потребители“) | ✅ тествано локално |
| Вход с Microsoft акаунт | ✅ приложение „Сигнали Д.Дъбник – вход“ |
| Вход с Google / Facebook | ⏳ стъпка 5: ключове от Google и Meta |
| Потвърждаване на имейла с код, забравена парола | ⏳ стъпка 6: пощенска кутия за изпращане |
| Сървър (API) в интернет | ⏳ стъпка 4: къде да работи |

> **Без Azure.** Няма Azure Functions и Entra External ID. API-то е обикновен Node.js сървър (`api/server.mjs`),
> а профилите на гражданите са в SharePoint списъка „Потребители“. Паролите са хеширани (scrypt), никога в чист вид.
>
> **Пароли за приложения са забранени** от политиката на tenant-а bulmail.eu, затова кодът влиза в SharePoint със сертификат
> (`.secrets/graph-app.key`, не е в git, важи до 3.12.2028). Нов сертификат:
> `openssl req -x509 -newkey rsa:2048 -nodes -keyout .secrets/graph-app.key -out .secrets/graph-app.crt -days 730 -subj "/CN=signals-api-graph"`,
> после `provisioning/03-cert-and-microsoft-login.ps1 -CertPath ..\.secrets\graph-app.crt`.

| # | Какво | Къде |
|---|-------|------|
| 1 | Сайтът на report.ddabnik.net | GitHub + DNS |
| 2 | SharePoint сайт и списъци | Microsoft 365 (скриптове) |
| 3 | Достъп на сървъра до SharePoint, вход с Microsoft | Microsoft 365 (скриптове) |
| 4 | Сървър (API) | Всеки хостинг с Node.js 20+ |
| 5 | Вход с Google и Facebook | Google Cloud, Meta for Developers |
| 6 | Имейли с кодове | Exchange Online (скрипт) |
| 7 | Работа на редакцията | SharePoint + Power Automate |

Всички настройки на сървъра са в `api/local.settings.json` (не е в git; шаблон: `api/local.settings.sample.json`).
Скриптовете в `provisioning/` ги попълват сами. На хостинг същите имена се задават като променливи на средата.

---

## 1. Уебсайт на report.ddabnik.net (GitHub Pages)

1. GitHub репо → **Settings → Pages → Source: GitHub Actions**, **Custom domain:** `report.ddabnik.net`.
2. DNS (Cloudflare): `CNAME report → ddabniknet.github.io`, **DNS only** (сиво облаче), иначе грешка 526.
3. След като GitHub издаде сертификат → **Enforce HTTPS**.

## 2. SharePoint

```powershell
cd provisioning
.\setup-all.ps1 -TenantHost bulmaileu.sharepoint.com   # сайт, „Сигнали“, „Снимки на сигнали“, приложение за достъп
.\04-users-list.ps1                                    # списък „Потребители“
```

Списъкът **„Потребители“** съдържа по един ред за всеки профил. *Ключ за вход* е `email:<адрес>`, `google:<id>`, `facebook:<id>` или `microsoft:<id>`.
- **Блокиран = Да** спира профила веднага (до 1 минута).
- Не редактирайте *Парола (хеш)*, *Код (хеш)* и *Версия на сесиите*.
- Изтриване на профил по заявка на гражданина: изтрийте реда. Сигналите му остават, с *ID на подателя* `u<номер>`.

## 3. Достъп до SharePoint и вход с Microsoft

```powershell
.\03-cert-and-microsoft-login.ps1 -CertPath ..\.secrets\graph-app.crt
```
Качва сертификата в приложението за достъп и създава „Сигнали Д.Дъбник – вход“ (вход с Outlook/Hotmail/служебен акаунт).
За нов адрес на сайта добавете го в `-RedirectUris`.

## 4. Сървър (API)

`api/` е самостоятелен Node.js 20+ сървър без външни услуги, освен Microsoft Graph:
```bash
cd api && npm ci --omit=dev && npm start      # слуша на PORT (по подразбиране 7071), адреси /api/...
```
Работи на всеки хостинг с Node.js (VPS, хостинг на ddabnik.net, Render, Railway, Fly.io и др.) зад HTTPS.

Променливи на средата (стойностите са в `api/local.settings.json`):

| Име | Бележка |
|-----|---------|
| `GRAPH_TENANT_ID`, `GRAPH_CLIENT_ID`, `GRAPH_CERT_THUMBPRINT` | достъп до SharePoint |
| `GRAPH_CERT_PRIVATE_KEY` | съдържанието на `.secrets/graph-app.key` (или `GRAPH_CERT_PRIVATE_KEY_PATH` към файла) |
| `SP_SITE_ID`, `SP_LIST_ID`, `SP_DRIVE_ID`, `SP_USERS_LIST_ID` | SharePoint |
| `SESSION_SECRET` | случаен низ ≥ 32 знака; смяната му изкарва всички от профилите им |
| `API_PUBLIC_URL` | публичният адрес на API-то, напр. `https://api.ddabnik.net/api` |
| `SITE_ORIGINS` | `https://report.ddabnik.net` (+ `http://localhost:5173` за разработка) |
| `MS_CLIENT_ID` | вход с Microsoft |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | стъпка 5 |
| `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET` | стъпка 5 |
| `MAIL_FROM` | стъпка 6 |

После в GitHub: **Settings → Secrets and variables → Actions → Variables** → `API_BASE` = `API_PUBLIC_URL`, и **Actions → Website → Run workflow**.

## 5. Вход с Google и Facebook

Redirect адресите сочат към API-то (`<API_PUBLIC_URL>` от стъпка 4). За локална проба добавете и `http://localhost:7071/api/...`.

### Google
1. console.cloud.google.com → нов проект „Сигнали Д.Дъбник“.
2. **Google Auth Platform → Branding**: име, лого, имейл за поддръжка, домейн `ddabnik.net`, поверителност `https://report.ddabnik.net/poveritelnost.html`, правила `https://report.ddabnik.net/pravila.html`. **Audience → Publish app**.
3. **Clients → Create client → Web application** → Authorized redirect URIs:
   ```
   <API_PUBLIC_URL>/auth/google/callback
   http://localhost:7071/api/auth/google/callback
   ```
4. Client ID и Client secret → `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` в `api/local.settings.json`.

### Facebook
1. developers.facebook.com → **Create app** → *Authenticate and request data from users with Facebook Login*.
2. **App settings → Basic**: Privacy Policy URL `https://report.ddabnik.net/poveritelnost.html`, *User data deletion* → `https://report.ddabnik.net/iztrivane.html`, категория, икона.
3. **Facebook Login → Settings → Valid OAuth Redirect URIs:** `<API_PUBLIC_URL>/auth/facebook/callback` (localhost се допуска автоматично в режим Development).
4. Permissions: `email`, `public_profile`. Превключете приложението в **Live**.
5. App ID и App secret → `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`.

Бутоните „Вход с Google/Facebook“ се появяват сами, щом ключовете са зададени.

## 6. Имейли с кодове (потвърждаване на имейла, забравена парола)

Създайте пощенска кутия, напр. споделена `signali@…` (без лиценз), и пуснете:
```powershell
.\05-mail.ps1 -Mailbox signali@bulmail.eu
```
Приложението получава право да изпраща **само от тази кутия** (Exchange RBAC for Applications). Прилага се до 1 час.
Докато `MAIL_FROM` е празно, регистрацията с имейл работи **без** потвърждение и „Забравена парола“ не е налична.

## 7. Работа на редакцията

### Изгледи в списъка „Сигнали“ (SharePoint → списък → *Create new view*)
- **За преглед:** филтър *Публикуван = Не* и *Статус = Нов*, сортиране по дата (най-новите първи).
- **Активни:** *Статус* не е *Решен* и не е *Отхвърлен*; групиране по *Населено място*.

### Преглед на сигнал
1. Проверете текста и снимките (в „Снимки на сигнали“, папка с номера на сигнала). Махнете лични данни, ако има.
2. **Публикуван = Да**, после сменете **Статус** (Проверен → Изпратен към институция → В процес → Решен).
3. **Публичен отговор:** вижда се на картата (напр. „Общината е уведомена с писмо № …“).
4. **Вътрешни бележки:** не се показват никъде публично.

### Известия (Power Automate → Create → Automated cloud flow)
- **Нов сигнал → имейл до редакцията:** тригер *SharePoint – When an item is created* (сайт „Сигнали“, списък „Сигнали“) → *Office 365 Outlook – Send an email (V2)*.
- **Смяна на статуса → имейл до подателя:** *When an item or a file is modified* → *Get changes for an item or a file* → условие *Has Column Changed: Status* → имейл до *Имейл на подателя*.

---

## Локална разработка

```bash
cd api && npm install && npm run dev     # http://localhost:7071/api (рестартира се при промяна)
cd web && npm install && npm run dev     # http://localhost:5173  (web/.env.local: VITE_API_BASE=http://localhost:7071/api)
```

## Проверка след пускане
- [ ] report.ddabnik.net се отваря с HTTPS и показва границите на общината
- [ ] Регистрация с имейл (с код, ако е включена стъпка 6), вход, „Забравена парола“
- [ ] Вход с Google, Facebook и Microsoft
- [ ] Подаване на сигнал със снимка от телефон, с GPS
- [ ] Сигналът се появява в SharePoint, **не** се вижда на картата
- [ ] След *Публикуван = Да* се вижда на картата до 1 минута, със снимките
- [ ] „Моите сигнали“ показва статуса
- [ ] Профил с *Блокиран = Да* не може да подава сигнали
- [ ] В поверителност/изтриване са попълнени данните на администратора (маркирани в жълто)
