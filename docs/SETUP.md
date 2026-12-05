# Настройка на системата за сигнали – стъпка по стъпка

## Текущо състояние (5.12.2026)

| Стъпка | Състояние |
|--------|-----------|
| Сайт на **https://report.ddabnik.net** (GitHub Pages, HTTPS) | ✅ при всеки push в `main` |
| API на **https://report-api.ddabnik.net/api** (Cloudflare Worker `ddabnik-signali`) | ✅ `cd api && npm run deploy` |
| SharePoint: „Сигнали“, „Снимки на сигнали“, „Потребители“ (+ роли, публично име, GPS точност) | ✅ |
| Регистрация с имейл и парола, вход с Microsoft | ✅ |
| Операторски панел **/operator.html** (статуси, публикуване, отговори, потребители и роли) | ✅ |
| Имейли от **noreply.report@ddabnik.net** (код при регистрация, забравена парола, известия за статус) | ✅ |
| Вход с Google / Facebook | ✅ |
| Лоялност (точки, 10 нива, значки, класация по период и село, публични профили), „И аз го виждам“, следване, коментари – списък „Активност“ | ✅ `provisioning/07-activity-list.ps1` |
| Подкатегории (колона „Подкатегория“), нови категории, автоматично „спешно“ | ✅ `provisioning/08-categories.ps1` |
| Обратна връзка за сайта и заявки по GDPR (раздели в операторския панел; GDPR – само за администратори) | ✅ в „Активност“, без нови колони |

> **Без Azure.** Сайтът е в GitHub Pages (DNS записът `report` е „DNS only“), а API-то е Cloudflare Worker
> на собствения поддомейн `report-api.ddabnik.net` (безплатният план стига; DNS записът и сертификатът се създават сами).
> Профилите на гражданите са в SharePoint списъка „Потребители“; паролите са хеширани (PBKDF2-SHA256, 100 000 рунда).
>
> **Първи администратор:** регистрирайте се на сайта, после в SharePoint → „Потребители“ → вашия ред → **Роля = Администратор**.
> След до 1 минута излезте и влезте отново – в менюто се появява „Операторски панел“. Оттам давате роли на други хора.
>
> **Пароли за приложения са забранени** от политиката на tenant-а bulmail.eu, затова кодът влиза в SharePoint със сертификат
> (`.secrets/graph-app.key`, не е в git, важи до 3.12.2028). Нов сертификат:
> `openssl req -x509 -newkey rsa:2048 -nodes -keyout .secrets/graph-app.key -out .secrets/graph-app.crt -days 730 -subj "/CN=signals-api-graph"`,
> после `provisioning/03-cert-and-microsoft-login.ps1 -CertPath ..\.secrets\graph-app.crt` и `npx wrangler secret put GRAPH_CERT_PRIVATE_KEY < ..\.secrets\graph-app.key`.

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
2. DNS (Cloudflare): `CNAME report → ddabniknet.github.io`, **DNS only** (сиво облаче), иначе грешка 526. ✅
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

## 4. Сървър (API) и сайт – Cloudflare Worker

`api/wrangler.toml` описва Worker-а: API-то на `https://report-api.ddabnik.net/api`. В GitHub променливата `API_BASE` е същият адрес.
```bash
cd api
npx wrangler login                 # веднъж, с акаунта, в който е ddabnik.net
npm run deploy                     # качва API-то
```
Обикновените настройки са в `[vars]` на `wrangler.toml`. Тайните се задават веднъж (стойностите не минават през git):
```bash
npx wrangler secret put GRAPH_CERT_PRIVATE_KEY < ../.secrets/graph-app.key
node -e "process.stdout.write(require('crypto').randomBytes(48).toString('base64url'))" | npx wrangler secret put SESSION_SECRET
npx wrangler secret put GOOGLE_CLIENT_SECRET      # след стъпка 5
npx wrangler secret put FACEBOOK_APP_SECRET       # след стъпка 5
```
Смяната на `SESSION_SECRET` изкарва всички от профилите им. Логове: `npx wrangler tail`.

Същият код върви и на Node.js 20+ (`npm start`), ако някога се смени хостингът.

## 5. Вход с Google и Facebook

Redirect адресите сочат към API-то: `<API_PUBLIC_URL>` = `https://report-api.ddabnik.net/api`. За локална проба добавете и `http://localhost:7071/api/...`.

### Google
1. console.cloud.google.com → нов проект „Сигнали Д.Дъбник“.
2. **Google Auth Platform → Branding**: име, лого, имейл за поддръжка, домейн `ddabnik.net`, поверителност `https://report.ddabnik.net/poveritelnost.html`, правила `https://report.ddabnik.net/pravila.html`. **Audience → Publish app**.
3. **Clients → Create client → Web application** → Authorized redirect URIs:
   ```
   <API_PUBLIC_URL>/auth/google/callback
   http://localhost:7071/api/auth/google/callback
   ```
4. Client ID → `GOOGLE_CLIENT_ID` в `api/wrangler.toml`; Client secret → `npx wrangler secret put GOOGLE_CLIENT_SECRET`; после `npm run deploy`.

### Facebook
1. developers.facebook.com → **Create app** → *Authenticate and request data from users with Facebook Login*.
2. **App settings → Basic**: Privacy Policy URL `https://report.ddabnik.net/poveritelnost.html`, *User data deletion* → `https://report.ddabnik.net/iztrivane.html`, категория, икона.
3. **Facebook Login → Settings → Valid OAuth Redirect URIs:** `<API_PUBLIC_URL>/auth/facebook/callback` (localhost се допуска автоматично в режим Development).
4. Permissions: `email`, `public_profile`. Превключете приложението в **Live**.
5. App ID → `FACEBOOK_APP_ID` в `api/wrangler.toml`; App secret → `npx wrangler secret put FACEBOOK_APP_SECRET`; после `npm run deploy`.

Бутоните „Вход с Google/Facebook“ се появяват сами, щом ключовете са зададени.

## 6. Имейли с кодове (потвърждаване на имейла, забравена парола)

Споделената кутия **noreply.report@ddabnik.net** е настроена ✅. При нужда (напр. нова кутия) пуснете:
```powershell
.\05-mail.ps1 -Mailbox noreply.report@ddabnik.net
```
Приложението получава право да изпраща **само от тази кутия** (Exchange RBAC for Applications). Прилага се до 1 час.
После задайте `MAIL_FROM = "noreply.report@ddabnik.net"` в `api/wrangler.toml` и `npm run deploy`. Докато `MAIL_FROM` е празно, регистрацията с имейл работи **без** потвърждение и „Забравена парола“ не е налична.

## 7. Работа на редакцията

**Операторски панел: https://report.ddabnik.net/operator.html** (роля „Оператор“ или „Администратор“)
- **За преглед:** нови непубликувани сигнали. Отметнете няколко (или всички) и ги **одобрете наведнъж**, сменете статуса, **обединете дублите** или отхвърлете.
- Клавиши: **A** одобри · **R** отхвърли · **J/K** следващ/предишен. На телефон – **режим „карти“**: плъзнете надясно = одобри, наляво = отхвърли.
- **Шаблони за отговор** – един клик при отговор (раздел „Шаблони“). Публичният отговор отива по имейл до подателя и до следващите сигнала.
- **Вътрешни бележки** не се показват никъде публично; коментарите на граждани могат да се скриват.
- **Потребители** (само администратор): роли, блокиране, точки и история, ръчни точки и значки („Помощник“, „Герой на общината“).
- **Статистика** по села и категории, изтегляне в CSV за Excel.

**Точки:** нов сигнал +10, снимка +5, публикуван +20, решен +50, „И аз го виждам“ +2, отхвърлен −20 (може да се пропусне).
**Нива:** Наблюдател 0 · Съсед 100 · Активист 250 · Пазител 500 · Посланик 1000. Пълното име се показва публично само ако гражданинът е избрал това в профила си, иначе „Анонимен съсед“.

Същите данни могат да се редактират и директно в SharePoint (тогава не тръгват имейли до подателя).

### Старият начин – директно в SharePoint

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
