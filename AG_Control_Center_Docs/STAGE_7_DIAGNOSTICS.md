# AG Control Center — Документация Этапа 7: Диагностика и система логирования

**Дата выполнения:** 24 ноября 2026 г.  
**Рабочая директория:** `C:\AG\AG-Control-Center`  
**Статус этапа:** Завершён успешно (100%)

---

## 1. Реализация `LoggerService` (`src/main/services/LoggerService.ts`)

- **Файловое хранение:** логи записываются в `%APPDATA%\ag-control-center\logs\ag-control-center-YYYY-MM-DD.log`.
- **Уровни логирования:** `INFO`, `WARN`, `ERROR`, `DEBUG`.
- **Формат записи:** `[YYYY-MM-DD HH:mm:ss] [LEVEL] [Source] Message | {details}` с сохранением `Stack Trace` для ошибок.
- **Ротация и квота:**
  - Максимальный размер одного файла: **2 МБ** (при превышении выполняется ротация в `ag-control-center-YYYY-MM-DD.<N>.log`).
  - Максимальный общий объём логов: **10 МБ** (самые старые `.log`-файлы удаляются автоматически).
- **Защита секретов:** функции `redactSensitiveString()` и `redactSensitiveDetails()` автоматически маскируют поля `password`, `token`, `access_token`, `refresh_token`, `token_json`, `client_secret`, `cookie`, `authUrl`, заголовки `Bearer ...`, JWT (`eyJ...`) и OAuth query-параметры (`code=`, `access_token=` и др.).
- **Управление:** поддерживаются `getStats()`, `openLogsFolder()` (через `shell.openPath`) и `clearLogs()`.

---

## 2. Реализация `DiagnosticsService` (`src/main/services/DiagnosticsService.ts`)

- **Общая информация (`getSystemOverview()`):** версия приложения, Electron, Node.js, ОС Windows, путь к Antigravity, статусы всех сервисов.
- **Проверка компонентов:** обнаружение Antigravity, доступность CLI Antigravity Manager, готовность `LoggerService` и папки логов, состояние `NetworkService`, проверка IPC-связи.
- **Экспорт TXT-отчёта (`exportReport()`):** сохранение через системный `dialog.showSaveDialog` с автоматическим обезличиванием токенов, секретов и email-адресов (`[REDACTED_EMAIL]`, `[REDACTED]`).
- **Реальные процессы:** `getProcessDiagnostics()` возвращает реальные процессы Antigravity из `AntigravityService` (фиктивные PID удалены).

---

## 3. Обработка ошибок во всех сервисах

- `AntigravityService`, `AccountService`, `NetworkService` и `DiagnosticsService` подключены к `LoggerService`.
- В `src/main/index.ts` добавлены глобальные обработчики `uncaughtException` и `unhandledRejection` с записью Stack Trace.

---

## 4. Интерфейс (`DiagnosticsPage.tsx`)

- Секция **Общая информация** (версии, ОС, путь, активные сервисы).
- Секция **Проверка компонентов** (6 индикаторов готовности, размер и количество файлов логов).
- Секция **Экспресс-тест DNS** и **Статус внутренних сервисов**.
- Секция **Последние события**: фильтрация (`ALL`, `INFO`, `WARN`, `ERROR`, `DEBUG`), поиск по тексту/источнику/стеку, цветовые бейджи уровней, отображение Stack Trace, кнопки «Папка логов», «Обновить», «Экспортировать отчёт» и «Очистить» (с модальным окном подтверждения).

---

## 5. Результаты проверок

- `tsc --noEmit` и `vite build`: успешно, 0 ошибок (Renderer `348.49 kB`, Main `63.66 kB`, Preload `4.32 kB`).
- Electron Smoke Test (`SMOKE_TEST=true`): пройден, код выхода `0`.
- Проверка записи на диск: подтверждено создание и чтение файла `C:\Users\El89g\AppData\Roaming\ag-control-center\logs\ag-control-center-2026-11-24.log`.
