# Аудит существующей инфраструктуры и компонентов Antigravity

**Дата проведения аудита:** 22 ноября 2026 г.  
**Рабочая директория:** `C:\AG`  
**Целевой проект:** AG Control Center (Windows Desktop Application)  
**Статус документа:** Завершён (Этап 1: Аудит и проектирование)

---

## 1. Введение и цели аудита

Настоящий документ фиксирует результаты всестороннего безопасного аудита (read-only) локального окружения, существующего скриптового инструментария в `C:\AG`, установленных версий Antigravity, Antigravity Manager, Antigravity IDE, CLI `agy`, а также сетевого компонента AG Unlocker (DNS-релея).

Все исследования проводились без изменения состояния системы:
- Существующие файлы и конфигурации не модифицировались.
- Сетевые компоненты, правила DNS и NRPT не переключались.
- Службы, реестр и планировщик заданий не изменялись.
- Активные процессы Antigravity и Unlocker не прерывались.
- Авторизационные токены и механизмы защиты профилей не компрометировались.

---

## 2. Анализ файлов в директории `C:\AG`

В рабочей директории `C:\AG` обнаружены следующие файлы и каталоги:

| Имя объекта | Размер | Назначение / Содержание | Статус проверки |
|---|---|---|---|
| `ag-mode.ps1` | 17 010 байт | Основной скрипт PowerShell 5.1 для управления Unlocker DNS | **Фактически проверен** (полный построчный анализ) |
| `ag-mode.ps1.before-restoredat.bak` | 16 953 байт | Резервная копия скрипта до исправления присвоения `RestoredAt` | **Фактически проверен** (выполнен `Compare-Object`) |
| `dns-task.xml` | 1 363 байт | XML-дефиниция задания планировщика Windows `\AG Unlocker DNS` | **Фактически проверен** (прочитан XML-манифест) |
| `backup/nrpt-before.xml` | 32 032 байт | Clixml-дамп правил NRPT до изменения состояния | **Фактически проверен** (проверена структура объектов CIM) |
| `backup/tasks-before.xml` | 69 170 байт | Clixml-дамп заданий планировщика до изменения | **Фактически проверен** (проверена структура заданий) |

---

## 3. Детальный разбор работы `ag-mode.ps1`

Скрипт `ag-mode.ps1` предназначен для безопасного управления состоянием локального DNS-релея AG Unlocker.

### 3.1. Параметры и повышение привилегий
- Скрипт принимает обязательный параметр `-Mode` со значениями `status`, `off`, `on` и опциональный `-NoPause`.
- **Механизм самовозвышения (Self-Elevation):** строки 33–39 проверяют `[Security.Principal.WindowsPrincipal]::IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)`. Если процесс не повышен, скрипт перезапускает себя через `Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ...)`.

### 3.2. Конфигурационные константы
- Корень Unlocker: `C:\ProgramData\AGUnlocker`
- Исполняемый файл: `C:\ProgramData\AGUnlocker\ag_dns.exe`
- Задания планировщика: `'AG Unlocker DNS'` и `'AG Unlocker Watchdog'` (путь `\`)
- Метка правил NRPT: `'AG_UNLOCKER_NRPT_V2'`
- Контролируемые DNS-пространства:
  - `cloudcode-pa.googleapis.com`
  - `daily-cloudcode-pa.googleapis.com`
  - `aicode.googleapis.com`
- Директория состояния: `C:\ProgramData\AGSwitch`
- Файл состояния: `C:\ProgramData\AGSwitch\state.json`
- Файл резервной копии правил: `C:\ProgramData\AGSwitch\nrpt-rules.xml`
- Ожидаемые аргументы задач:
  - `'AG Unlocker DNS'` -> `--dns-forwarder`
  - `'AG Unlocker Watchdog'` -> `--watchdog`

### 3.3. Реализованные функции

1. **`Get-AgRules`:**  
   Запрашивает правила NRPT через `Get-DnsClientNrptRule`, фильтруя их по признаку `$_.Comment -eq 'AG_UNLOCKER_NRPT_V2'`.
2. **`Get-AgDnsProcesses`:**  
   Ищет процессы `ag_dns.exe` через WMI/CIM (`Win32_Process`), строго сверяя путь исполняемого файла с `C:\ProgramData\AGUnlocker\ag_dns.exe` (исключает случайное завершение сторонних одноимённых бинарников).
3. **`Get-AgTasks`:**  
   Проверяет задания `AG Unlocker DNS` и `AG Unlocker Watchdog`. Строго валидирует, что у каждого задания ровно 1 Action, и он ссылается именно на `ag_dns.exe` с точными аргументами (`--dns-forwarder` / `--watchdog`). При любых расхождениях выбрасывает исключение и предотвращает любые мутации.
4. **`Get-AgPortListeners`:**  
   Проверяет наличие TCP-сокета на порту `53129` в состоянии `Listen` (`Get-NetTCPConnection`).
5. **`Show-Status`:**  
   Формирует консольный отчёт о состоянии: статус задач, список активных правил NRPT, список процессов `ag_dns.exe`, статус прослушивания порта 53129, тестовое A-record разрешение трёх доменов (`Resolve-DnsName`), а также содержимое файла сохранённого состояния.
6. **`Assert-AntigravityClosed`:**  
   Критический барьер безопасности. Проверяет запущенные процессы `Antigravity`, `language_server`, `agy`. Если хотя бы один активен, скрипт выбрасывает исключение и блокирует переход в режим `off`, предотвращая обрыв соединения или зависание языкового сервера.
7. **`Assert-ExpectedRules`:**  
   Проверяет, что в системе зарегистрировано ровно 3 правила NRPT с тегом `AG_UNLOCKER_NRPT_V2`, и что они покрывают все 3 целевых пространства имён.
8. **`Stop-AgDnsProcesses`:**  
   Останавливает сначала процесс с флагом `--watchdog`, затем с `--dns-forwarder`. Делает паузу 2 секунды, проверяет оставшиеся процессы и принудительно завершает их.
9. **`Restore-SavedState` (режим `on`):**  
   - Читает `state.json` и `nrpt-rules.xml`.
   - Восстанавливает отсутствующие правила NRPT через `Add-DnsClientNrptRule`.
   - Включает задания (`Enable-ScheduledTask`), восстанавливает их статус выполнения (запускает те, что были активны до отключения: сначала DNS forwarder, затем Watchdog).
   - Очищает локальный DNS-кэш (`Clear-DnsClientCache`).
   - Проверяет успешность восстановления.
   - Фиксирует `Mode = "ON"` и дату восстановления `RestoredAt` в `state.json`.
10. **Режим `off`:**  
    - Выполняет `Assert-AntigravityClosed`.
    - Фиксирует моментальный снимок задач и правил в `nrpt-rules.xml` и `state.json` (статус `OFF_IN_PROGRESS`).
    - Отключает задания (`Disable-ScheduledTask`).
    - Останавливает задачи (`Stop-ScheduledTask`).
    - Завершает процессы `ag_dns.exe`.
    - Удаляет ровно 3 целевых правила NRPT (`Remove-DnsClientNrptRule`).
    - Сбрасывает кэш DNS (`Clear-DnsClientCache`).
    - Верифицирует, что правила удалены, процессов нет, порт 53129 освобождён.
    - Переводит `state.json` в режим `OFF`.

---

## 4. Результаты аудита сетевого компонента Unlocker

В ходе прямого немодифицирующего сканирования системы обнаружено:

1. **Бинарные файлы компонента:**
   - Расположение: `C:\ProgramData\AGUnlocker\ag_dns.exe` (размер 10 936 320 байт, дата: 12.11.2026).
   - Запущенные процессы: 2 процесса `ag_dns.exe` (PID 8984 и PID 22592).
   - Локальный порт: `127.0.0.1:53129` слушает процесс PID 22592.
2. **Конфигурация пользователя (`%LOCALAPPDATA%\AGUnlocker`):**
   - `settings.json`: содержит конфигурацию `client_patch=true`, `auto_patch=true`, ключ лицензии, флаги `dns=true`, `local_proxy=true`, `group_proxy=true`, путь к IDE: `C:\Users\El89g\AppData\Local\Programs\Antigravity IDE`.
   - `gate.json`: фиксирует текущий активный маршрут: `"через ваш VPN"` с задержкой 304 мс, выход `DE` (Германия), версия протокола 48.
   - `relay.version`: значение `48`.
   - `renderer.txt`: значение `ok dx12 2.31.2` (подтверждает версию Unlocker 2.31.2).
   - `forwarder.log` и `watchdog.log`: активные логи обработки DNS-запросов к доменам Google Cloud Code / AI Code.
3. **Состояние планировщика Windows:**
   - Задание `\AG Unlocker DNS` находится в состоянии **Running**.
   - Задание `\AG Unlocker Watchdog` находится в состоянии **Running**.
4. **Состояние NRPT (Name Resolution Policy Table):**
   - Зарегистрированы 3 правила с тегом `AG_UNLOCKER_NRPT_V2`.
   - Пространства имён перенаправляются на локальный релей `127.0.0.53` и внешний fallback `31.25.239.132`.
5. **Состояние переключателя (`C:\ProgramData\AGSwitch\state.json`):**
   - `Mode`: `"ON"`.
   - Задачи `AG Unlocker DNS` и `AG Unlocker Watchdog` отмечены как `Enabled: true`, `WasRunning: true`.
   - Зафиксирована дата последнего восстановления `RestoredAt`.

---

## 5. Аудит установленного Antigravity Manager и CLI

### 5.1. Расположение и версионирование
- **Исполняемый файл GUI:**  
  `C:\Users\El89g\AppData\Local\antigravity_manager\app-0.33.1\antigravity-manager.exe`  
  Платформа развёртывания: Electron, упаковщик Squirrel.Windows (`Update.exe` в родительском каталоге).
- **Изолированный Node.js runtime:**  
  `C:\Users\El89g\AppData\Local\antigravity_manager\app-0.33.1\resources\standalone\node\node.exe` (Node.js v24.x).
- **Автономный CLI скрипт:**  
  `C:\Users\El89g\AppData\Local\antigravity_manager\app-0.33.1\resources\standalone\cli\main.cjs` (529 КБ).
- **Динамичность версии:**  
  Папка `app-0.33.1` изменяется при обновлениях через Squirrel. Наш AG Control Center должен резолвить актуальный путь динамически через сканирование каталога `%LOCALAPPDATA%\antigravity_manager` с выбором директории `app-*` с наивысшей semver-версией.

### 5.2. Архитектура и зависимости Antigravity Manager
Из анализа `package.json` (`resources\standalone\package.json`) выяснено:
- Стек приложения: Electron 37, Node.js >= 24, Vite 7, React 19, TailwindCSS, Fastify / NestJS, `@orpc/client` / `@orpc/server`, `better-sqlite3`, `drizzle-orm`, `@napi-rs/keyring`, `keytar`, `winston`, `commander`.
- CLI построен на библиотеке `commander` и взаимодействует с сервисом через локальный RPC-клиент (`CoreRpcClient`).

### 5.3. Возможности CLI Antigravity Manager
Вызов CLI через автономный Node.js предоставил следующее дерево команд:

1. **`service` — Управление фоновой службой:**
   - `service status` — возвращает текущее состояние службы (`stopped` или `running`).
   - `service start` — запуск локальной фоновой службы (core).
   - `service stop` — корректная остановка службы.
2. **`account` — Управление аккаунтами Google:**
   - `account list [--source cloud|local]` — просмотр сохранённых аккаунтов.
   - `account current [--target classic|ide|agy]` — отображение активного аккаунта для выбранного клиента.
   - `account snapshot [--target <target>]` — сохранение снимка текущего аккаунта клиента.
   - `account switch [--target <target>] <account-id>` — переключение клиента на сохранённый аккаунт.
   - `account switch-status` — просмотр результатов и этапов переключения.
   - `account login` — интерактивная авторизация нового аккаунта через standalone core.
3. **`tools` — Настройка клиентских инструментов:**
   - `tools status <tool>` — проверка состояния интеграции инструмента.
   - `tools configure <tool>` — конфигурирование инструмента.
   - `tools restore <tool>` — откат к оригинальной резервной копии настроек инструмента.
   - `tools remove <tool>` — отключение связи с менеджером с сохранением остальных настроек.
   - `tools dsh` — управление профилем DSH.

### 5.4. Механизм блокировки и защиты профиля (Profile Ownership)
При попытке выполнения команды `account list` CLI вернул:
`Profile is already owned by desktop process 20184` (код возврата 1).

**Анализ механизма в коде `cli/main.cjs`:**
1. На платформе Windows Antigravity Manager использует именованный пайп:  
   `\\.\pipe\antigravity-manager-profile-owner-v1-<userScope>`  
   где `<userScope>` — первые 16 символов SHA-256 хэша от пути домашней директории пользователя в нижнем регистре.
2. Когда запущен графический интерфейс `antigravity-manager.exe`, он открывает данный именованный пайп и выступает владельцем профиля (`kind: "desktop"`, `pid: 20184`).
3. При запуске CLI зондирует пайп (`probeProfileOwner`). Получив ответ `{"version":1,"kind":"desktop","pid":20184}`, CLI генерирует исключение `ProfileOwnershipError` и **прекращает работу**, чтобы исключить конкурентный доступ к базе данных и файлам состояния.
4. Фоновая служба core (`\\.\pipe\antigravity-manager-core-v1-<userScope>`) запускается только в том случае, если десктопный процесс не активен.

**Вывод для AG Control Center:**  
AG Control Center **не должен** вызывать мутирующие команды CLI, пока работает оригинальный Antigravity Manager Desktop, и **не должен** убивать процесс менеджера. Вместо этого AG Control Center должен:
- Отслеживать статус владения профилем через опрос именованного пайпа `profile-owner-v1`.
- Для чтения информации об аккаунтах открывать базу данных `cloud_accounts.db` в **режиме строгого чтения (read-only SQLite URI `?mode=ro`)**, что полностью безопасно и поддерживается SQLite WAL даже при работающем десктопном менеджере.

---

## 6. Аудит хранилищ данных Antigravity и клиентов

Обнаружены следующие структуры хранения данных в профиле пользователя:

### 6.1. Каталог `%USERPROFILE%\.antigravity-agent`
- `cloud_accounts.db` — основная SQLite база данных аккаунтов.  
  Проверены таблицы:
  - `accounts`: содержит поля `id`, `provider`, `email`, `name`, `avatar_url`, `token_json`, `quota_json`, `health_json`, `device_profile_json`, `device_history_json`, `created_at`, `last_used`, `status`, `is_active`, `proxy_url`, `proxy_priority`, `proxy_enabled`.
  - `settings`: системные настройки (активный ключ OAuth, текущий активный аккаунт для классического клиента `active_cloud_account.classic`).
  - `workspace_profiles`: профили рабочих пространств и привязки к аккаунтам.
- `gui_config.json`: файл настроек локального прокси (порт 8045), аудита трафика (`traffic_audit`), хранилища мыслей (`thought_store`), лимитов квот и моделей.
- `proxy-state\request-audit.db`: база данных аудита сетевых запросов.
- `error-diagnostics\app.errors.db`: база данных ошибок и сбоев.
- `classic-terms\*.json`: резервные копии состояний согласований (terms).
- `device_last_known_good\`: эталонные снимки состояния устройства.

### 6.2. Установленные клиенты Antigravity
В системе зафиксированы три поддерживаемых типа клиентов:

1. **Classic (Antigravity):**
   - Бинарник: `C:\Users\El89g\AppData\Local\Programs\antigravity\Antigravity.exe`
   - Версия: **44.9.1** (файл `version`)
   - Языковой сервер: `C:\Users\El89g\AppData\Local\Programs\antigravity\resources\bin\language_server.exe`
   - Конфигурации и состояние: `%APPDATA%\antigravity`
2. **IDE (Antigravity IDE):**
   - Бинарник: `C:\Users\El89g\AppData\Local\Programs\Antigravity IDE\Antigravity IDE.exe`
   - Конфигурации: `%APPDATA%\Antigravity IDE`
   - Расширения: `%USERPROFILE%\.antigravity-ide`
3. **CLI (`agy`):**
   - Бинарник: `C:\Users\El89g\AppData\Local\agy\bin\agy.exe` (238 МБ)
   - Доступен глобально в PATH.

---

## 7. Сводная таблица: Факт vs Предположение

| Объект исследования | Статус проверки | Детализация проверки |
|---|---|---|
| Скрипт `ag-mode.ps1` | **Фактически проверен** | Изучен исходный код, все функции, параметры, проверки и барьеры безопасности. |
| Файлы в `C:\AG` и `C:\AG\backup` | **Фактически проверен** | Проверены XML-файлы, резервные копии CIM-объектов, отличия .bak файла. |
| Задачи Unlocker в Планировщике | **Фактически проверен** | Выполнен `Get-ScheduledTask`. Обе задачи активны (Running), пути подтверждены. |
| Правила NRPT Unlocker | **Фактически проверен** | Выполнен `Get-DnsClientNrptRule`. 3 правила активны, тег `AG_UNLOCKER_NRPT_V2`, DNS 127.0.0.53. |
| Сокет 127.0.0.1:53129 | **Фактически проверен** | Выполнен `Get-NetTCPConnection`. Порт слушает `ag_dns.exe` (PID 22592). |
| Конфигурация Unlocker | **Фактически проверен** | Прочитаны `settings.json`, `gate.json`, `renderer.txt`, логи в `%LOCALAPPDATA%\AGUnlocker`. |
| Версия Antigravity Classic | **Фактически проверен** | Прочитан `version` (44.9.1), бинарники и `language_server.exe` найдены. |
| Версия Antigravity IDE | **Фактически проверен** | Пути подтверждены в `%LOCALAPPDATA%\Programs\Antigravity IDE`. |
| Наличие `agy.exe` | **Фактически проверен** | Путь `C:\Users\El89g\AppData\Local\agy\bin\agy.exe` подтверждён. |
| Antigravity Manager CLI | **Фактически проверен** | Протестированы команды `--help` для `service`, `account`, `tools`. |
| Блокировка профиля (Profile Owner) | **Фактически проверен** | Прочитан именованный пайп `profile-owner-v1`. Получен JSON `kind: desktop, pid: 20184`. |
| База данных `cloud_accounts.db` | **Фактически проверен** | Безопасно прочитана структура таблиц и текущие аккаунты в режиме `mode=ro`. |
| Поведение CLI при закрытом GUI менеджера | *Предположение (обоснованное кодом)* | По коду `main.cjs`, при отсутствии `profile-owner` CLI запускает headless core-сервис. |
| Возможность динамического апдейта Manager | *Предположение (обоснованное архитектурой)* | Squirrel обновляет `app-<version>`. Требуется динамический поиск актуальной папки. |
| Патчинг бинарников `language_server` | *Предположение (по комментариям ag-mode)* | В `ag-mode.ps1` указано, что бинарники могут быть пропатчены Unlocker'ом, скрипт их не трогает. |
