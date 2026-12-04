# Настройка на системата за сигнали – стъпка по стъпка

## Текущо състояние (4.12.2026)

| Стъпка | Състояние |
|--------|-----------|
| GitHub Pages, report.ddabnik.net | ✅ публикуван (HTTPS чака DNS промяна в Cloudflare: записът `report` да е „DNS only“) |
| SharePoint сайт `https://bulmaileu.sharepoint.com/sites/signali`, списък „Сигнали“, библиотека „Снимки на сигнали“ | ✅ създадени с `provisioning/setup-all.ps1` |
| Достъп на кода до SharePoint (приложение със Sites.Selected, **сертификат**) | ✅ тествано: запис, четене, снимка, изтриване |
| Вход с Microsoft акаунт (личен и служебен) | ✅ приложение „Сигнали Д.Дъбник – вход“, `MS_CLIENT_ID` е в GitHub |
| Сървър (Azure Functions) | ⏳ стъпка 4 |
| Вход с Google / Facebook / имейл и парола (External ID) | ⏳ стъпка 5: външен tenant, после `provisioning/04-external-id.ps1` |
| Вход без публикуван сървър | ✅ входът работи и без API; локално всичко (вход + запис в SharePoint) работи с `npm run dev` в `api` и `web` |

> **Пароли за приложения са забранени** от политиката на tenant-а bulmail.eu, затова кодът ползва сертификат (`.secrets/graph-app.key`, не е в git, важи до 3.12.2028).
> В Azure Function задайте `GRAPH_CERT_PRIVATE_KEY` = съдържанието на ключа и `GRAPH_CERT_THUMBPRINT`, вместо `GRAPH_CLIENT_SECRET`.
> Нов сертификат: `openssl req -x509 -newkey rsa:2048 -nodes -keyout .secrets/graph-app.key -out .secrets/graph-app.crt -days 730 -subj "/CN=signals-api-graph"` и после `provisioning/03-cert-and-microsoft-login.ps1 -CertPath ..\.secrets\graph-app.crt`.

Изпълнявайте стъпките по ред. Стойностите, които трябва да запишете, са отбелязани с 📝. Те се попълват в стъпки 4 и 6.

| # | Какво | Къде | Време |
|---|-------|------|-------|
| 1 | Сайтът да се отваря на report.ddabnik.net | GitHub + DNS | 15 мин |
| 2 | SharePoint сайт и списъци | Microsoft 365 | 10 мин |
| 3 | Достъп на сървъра до SharePoint | Microsoft 365 (Entra) | 5 мин |
| 4 | Сървър (API) | Azure | 20 мин |
| 5 | Вход с имейл, Google, Facebook | Entra External ID, Google, Meta | 1 ч (+ проверка от Meta) |
| 6 | Свързване на всичко | GitHub | 5 мин |
| 7 | Работен процес на редакцията | SharePoint + Power Automate | 20 мин |

---

## 1. Уебсайт на report.ddabnik.net (GitHub Pages)

1. В GitHub репото: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. **Custom domain:** `report.ddabnik.net` → Save.
3. При регистратора или в DNS на ddabnik.net добавете запис:
   `CNAME  report  →  <собственик-на-репото>.github.io`
   (за `github.com/ddabniknet/report` това е `ddabniknet.github.io`).
4. След като DNS проработи, включете **Enforce HTTPS**.

Още в този момент сайтът се отваря с картата и надпис „Системата се настройва“.

## 2. SharePoint: сайт, списък „Сигнали“ и библиотека „Снимки на сигнали“

1. SharePoint → **Create site → Team site**, име „Сигнали“, адрес `/sites/signali`, поверителност **Private**. Добавете членовете на редакцията.
2. На компютър с Windows отворете PowerShell в папка `provisioning` и стартирайте:
   ```powershell
   .\01-sharepoint.ps1 -SiteUrl https://<tenant>.sharepoint.com/sites/signali
   ```
   Влезте като администратор. Скриптът ще отпечата:
   📝 `SP_SITE_ID`, `SP_LIST_ID`, `SP_DRIVE_ID`

## 3. Приложение за достъп до SharePoint

```powershell
.\02-graph-app.ps1 -SiteUrl https://<tenant>.sharepoint.com/sites/signali
```
Скриптът създава приложение с право **Sites.Selected**. То има достъп **само до този един сайт**, не до целия Microsoft 365. Ще отпечата:
📝 `GRAPH_TENANT_ID`, `GRAPH_CLIENT_ID`, `GRAPH_CLIENT_SECRET`. Тайната се показва само веднъж. Важи 24 месеца; сложете си напомняне да я подновите.

## 4. Сървър (Azure Functions)

Нужен е Azure абонамент, свързан с Microsoft 365 tenant-а (portal.azure.com). При малък трафик плановете Flex Consumption са практически безплатни.

1. **Create → Function App → Flex Consumption**
   - Име: напр. `ddabnik-signali-api` 📝 (`AZURE_FUNCTIONAPP_NAME`)
   - Runtime: **Node.js 22**, регион: **West Europe** (или друг в ЕС)
2. Function App → **Settings → Environment variables**: добавете всички стойности от стъпки 2, 3 и 5:
   `CIAM_TENANT_ID`, `CIAM_TENANT_SUBDOMAIN`, `CIAM_CLIENT_ID`,
   `GRAPH_TENANT_ID`, `GRAPH_CLIENT_ID`, `GRAPH_CLIENT_SECRET`,
   `SP_SITE_ID`, `SP_LIST_ID`, `SP_DRIVE_ID`
3. Function App → **API → CORS**: добавете `https://report.ddabnik.net` и `http://localhost:5173`.
4. **Автоматично качване от GitHub (без пароли, чрез OIDC):**
   - Entra admin center → App registrations → **New registration** „github-deploy-report“.
   - **Certificates & secrets → Federated credentials → Add → GitHub Actions**: организация и репо, Entity: *Branch*, `main`.
   - Във Function App → **Access control (IAM) → Add role assignment → Website Contributor** → изберете „github-deploy-report“.
   - 📝 `AZURE_CLIENT_ID` (на github-deploy-report), `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`

Адресът на API-то е 📝 `API_BASE = https://<име>.azurewebsites.net/api`. Може да се види в Overview → Default domain.

## 5. Вход с имейл, Google и Facebook (Microsoft Entra External ID)

### 5.1 Външен tenant
Entra admin center (entra.microsoft.com) → **Overview → Manage tenants → Create → External**
- Tenant name: „Сигнали Д.Дъбник“, Domain: напр. `ddabniksignali` 📝 (`CIAM_TENANT_SUBDOMAIN`)
- Location: Europe, свържете го със същия Azure абонамент (първите 50 000 активни потребители на месец са безплатни).
- 📝 `CIAM_TENANT_ID` = Tenant ID на новия tenant.

**Превключете се в новия tenant** (горе вдясно → Switch tenant) за всички следващи стъпки.

### 5.2 Приложение и потребителски поток (със скрипт)
```powershell
cd provisioning
.\04-external-id.ps1 -Tenant <sub>.onmicrosoft.com
```
Скриптът иска вход с код (device code) като администратор на **външния** tenant и създава:
- приложение „Сигнали Д.Дъбник“ (SPA, `https://report.ddabnik.net/` и `http://localhost:5173/`, scope `Signals.Write`, admin consent);
- потребителски поток „Вход и регистрация – сигнали“ с **регистрация с имейл и парола** (имейлът се потвърждава с код);
- Google и Facebook, ако ключовете им са попълнени в `.secrets/social-login.json` (шаблон: `provisioning/social-login.sample.json`; папката не се качва в git).

Попълва `CIAM_*` в `api/local.settings.json` и `VITE_CIAM_*` в `web/.env.local` и показва точните redirect адреси за Google и Facebook.
След като добавите ключовете за Google/Facebook, пуснете скрипта отново – той само допълва.

### 5.3 Google
1. console.cloud.google.com → нов проект „Сигнали Д.Дъбник“.
2. **Google Auth Platform → Branding**: име, лого, имейл за поддръжка, домейни `ddabnik.net` и `ciamlogin.com`, линк към поверителност `https://report.ddabnik.net/poveritelnost.html`. **Audience → Publish app**.
3. **Clients → Create client → Web application**. Authorized redirect URIs (заменете `<id>` с CIAM_TENANT_ID и `<sub>` с поддомейна):
   ```
   https://<id>.ciamlogin.com/<id>/federation/oidc/accounts.google.com
   https://<id>.ciamlogin.com/<sub>.onmicrosoft.com/federation/oidc/accounts.google.com
   https://<sub>.ciamlogin.com/<id>/federation/oauth2
   https://<sub>.ciamlogin.com/<sub>.onmicrosoft.com/federation/oauth2
   ```
4. Client ID и Client secret → в `.secrets/social-login.json` (`google`) → пуснете `04-external-id.ps1` отново.

### 5.4 Facebook
1. developers.facebook.com → **Create app** → *Authenticate and request data from users with Facebook Login*.
2. **App settings → Basic**: Privacy Policy URL `https://report.ddabnik.net/poveritelnost.html`, User data deletion → *Data deletion instructions URL* `https://report.ddabnik.net/iztrivane.html`, категория, икона, App Domains `ciamlogin.com`.
3. **Facebook Login → Settings → Valid OAuth Redirect URIs:**
   ```
   https://<id>.ciamlogin.com/<id>/federation/oauth2
   https://<id>.ciamlogin.com/<sub>.onmicrosoft.com/federation/oauth2
   https://<sub>.ciamlogin.com/<id>/federation/oauth2
   https://<sub>.ciamlogin.com/<sub>.onmicrosoft.com/federation/oauth2
   ```
4. Permissions: `email` и `public_profile`. Превключете приложението в **Live**. Може да е нужна *Business verification*.
5. App ID и App secret → в `.secrets/social-login.json` (`facebook`) → пуснете `04-external-id.ps1` отново.

> Точните redirect адреси Entra показва и на страницата на всеки доставчик. Ако се различават от горните, ползвайте тези от Entra.

### 5.5 Брандиране
**Company branding → Default sign-in → Edit**: лого (`web/public/img/logo-dark.png`), фон `#0f2028`. **Languages → Add Bulgarian** (по желание с преведени текстове).

## 6. Свързване в GitHub

Repo → **Settings → Secrets and variables → Actions**

| Variables | Стойност |
|-----------|----------|
| `CIAM_TENANT_SUBDOMAIN` | от 5.1 |
| `CIAM_CLIENT_ID` | от 5.2 |
| `API_BASE` | от 4 |
| `AZURE_FUNCTIONAPP_NAME` | от 4 |

| Secrets | Стойност |
|---------|----------|
| `AZURE_CLIENT_ID` | github-deploy-report от 4 |
| `AZURE_TENANT_ID` | Microsoft 365 tenant ID |
| `AZURE_SUBSCRIPTION_ID` | Azure абонамент |

След това: **Actions → Website (GitHub Pages) → Run workflow** и **API (Azure Functions) → Run workflow**.

## 7. Работа на редакцията

### Изгледи в списъка „Сигнали“ (SharePoint → списък → *Create new view*)
- **За преглед:** филтър *Публикуван = Не* и *Статус = Нов*, сортиране по дата (най-новите първи).
- **Активни:** *Статус* не е *Решен* и не е *Отхвърлен*; групиране по *Населено място*.
- **Карта:** не е нужен изглед; картата на сайта показва всички с *Публикуван = Да*.

### Преглед на сигнал
1. Проверете текста и снимките (в „Снимки на сигнали“, папка с номера на сигнала). Махнете лични данни, ако има.
2. **Публикуван = Да**, после сменете **Статус** (Проверен → Изпратен към институция → В процес → Решен).
3. **Публичен отговор:** вижда се на картата (напр. „Общината е уведомена с писмо № …“).
4. **Вътрешни бележки:** не се показват никъде публично.

### Известия (Power Automate → Create → Automated cloud flow)
- **Нов сигнал → имейл до редакцията:** тригер *SharePoint – When an item is created* (сайт „Сигнали“, списък „Сигнали“) → *Office 365 Outlook – Send an email (V2)* с Заглавие, Категория, Населено място и линк към елемента.
- **Смяна на статуса → имейл до подателя:** тригер *When an item or a file is modified* → *Get changes for an item or a file* → условие *Has Column Changed: Status* = true → имейл до `Имейл на подателя`: „Сигнал № … е със статус …“ + Публичен отговор.

---

## Локална разработка

```bash
# API
cd api && npm install
cp local.settings.sample.json local.settings.json   # попълнете стойностите
npm run dev                                          # http://localhost:7071/api, без Azure Functions Core Tools
npm start                                            # същото през Azure Functions Core Tools v4 (по избор)

# Уебсайт
cd web && npm install
cp .env.example .env.local                           # VITE_API_BASE=http://localhost:7071/api
npm run dev                                          # http://localhost:5173
```

## Проверка след пускане
- [ ] report.ddabnik.net се отваря с HTTPS и показва границите на общината
- [ ] Вход с имейл (регистрация с код), с Google и с Facebook
- [ ] Подаване на сигнал със снимка от телефон, с GPS
- [ ] Сигналът се появява в SharePoint, **не** се вижда на картата
- [ ] След *Публикуван = Да* се вижда на картата до 1 минута, със снимките
- [ ] „Моите сигнали“ показва статуса
- [ ] Точка извън общината се отхвърля
- [ ] Имейлите от Power Automate пристигат
- [ ] В поверителност/изтриване са попълнени данните на администратора (маркирани в жълто)
