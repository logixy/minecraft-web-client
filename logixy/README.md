# Logixy Classic

Ветка `logixy` основана на `zardoy/minecraft-web-client` v3.3.0.
Для повторяемой сборки `build.py` накладывает изменения на официальный
`self-host.zip` этой версии, проверяя SHA-256. Обычная сборка исходников
из корня репозитория не применяет эти изменения.

Клиент 26.1 (775) подключается к Paper 26.3 (777) через ViaVersion и
ViaBackwards 5.13.2. В `site/` находятся PHP-точки входа, загрузчик,
обработчики звука, мира и предметов. Список активных скриптов — `bootstrap`
в `deploy/prepare-client.py`. Патчи `deploy/patch-client-*.py` проверяют
ожидаемые фрагменты клиентских сборок, включая отдельный Three.js worker.

## Сборка и тестирование

Из каталога `logixy/`, Python 3.10+, Node.js 24+, JDK 21:

```sh
npm ci --prefix gateway
export MINECRAFT_CLIENT_JAR=/path/to/Classic/minecraft.jar
python3 build.py
GRAVIT_HOME=/path/to/LaunchServer sh module/build.sh
export LOGIXY_CLIENT_UI_ORIGINAL="$PWD/build/client/static/js/index.434095cb.js"
export LOGIXY_INVENTORY_PINNED="$PWD/build/client/static/js/918.9c98ff18.js"
export LOGIXY_INVENTORY_POLYFILL="$PWD/build/client/static/js/lib-polyfill.4d7556d0.js"
export LOGIXY_INHERITED_PROTO="$PWD/build/client/logixy-proto.js"
npm test --prefix gateway
```

Для повторной сборки переместите `build/client` в резервную копию.
Дистрибутив игры, библиотеки Gravit, конфиги авторизации и ключи в Git не входят.
При обновлении проверьте хеш релиза, точки наложения патчей и оба рендерера.
Сначала публикуйте ресурсы из `build/client`, затем `index.html`.

## Gravit 5.5.5 и сайт

Для русских ников (включая Ё/ё, до 16 символов) соберите адаптер
`PAPER_HOME=/path/to/Classic sh paper/build.sh` с JDK 25. Нужны оба файла:

1. `build/LogixyClassicNames.jar` в `Classic/plugins` для первого пакета входа.
2. `build/LogixyProfiles.jar` в корне Classic. Добавьте параметр JVM
   `-javaagent:/path/to/Classic/LogixyProfiles.jar` до запуска ServerWrapper.
   Paper после авторизации повторно проверяет имя при создании профиля.
   Агент расширяет допустимый набор букв у `StringUtil.isValidPlayerName`
   только для проверенной версии класса. При несовпадении SHA-256 остаётся
   исходная проверка. В журнале ожидается `[LogixyProfiles] Paper 26.3 profile names enabled`.

Сборка привязана к Paper 26.3 build 277. Оставьте `online-mode` и `perform-username-validation`
включёнными. Исключение для первого пакета действует только для подключений с loopback,
имя и UUID по-прежнему проверяет Gravit. При обновлении перезапустите
LaunchServer, Classic и веб-шлюз.

1. Проверьте UUID профиля из `checkServer` в `module/src/net/logixy/webplay/GrantStore.java`.
   Установите `build/LogixyWebPlay_module.jar` в `LaunchServer/modules`.
   Для существующего MySQL-провайдера замените только тип ядра `mysql`
   на `logixy-webplay-mysql`. Сохраните параметры БД и `online-mode=true`.
2. Создайте два независимых ключа по 32 случайных байта в hex (`openssl rand -hex 32`).
   В `LaunchServer/config/LogixyWebPlay.json` задайте `{"siteKey":"<64 hex>","port":9275}`.
   Вне document root в `private/webplay-config.php` возвращайте PHP-массив
   с `siteKey` и `gatewayKey`. Перезапустите LaunchServer после установки.
3. Запустите `WEBPLAY_CONFIG=/private/gateway.json node gateway/gateway.js`.
   Пример содержимого: `{"gatewayKey":"<второй ключ>","clientDir":"/absolute/build/client","port":8092,"targetHost":"127.0.0.1","targetPort":3939}`.
   Слушатели 8092 и 9275 должны оставаться локальными.
4. Разместите `site/*.php` и `site/logixy-lx-round-*.png` в `www/webplay/`. Нужны существующие
   `www/auth/ProjectAuth.php`, `www/auth/config.php` и `/lc/getSkin.php`.
   Направьте `/webplay/api/vm/net/connect` в `connect.php`,
   `/webplay/client/` и WebSocket `…/api/vm/net/{ping,socket}` на шлюз.
   Прокси должен подменять `X-Real-IP` проверенным адресом клиента и
   передавать Upgrade. Не публикуйте `/internal/` и `/grant`.

PHP проверяет сессию сайта. Gravit сверяет ник и UUID, выдаёт одноразовое
разрешение на 30 секунд. Браузер получает только временный билет WebSocket.
Авторизация обычного лаунчера остаётся у исходного провайдера.
Адреса и Origin привязаны к Logixy; для другого домена согласуйте их в PHP,
шлюзе, скриптах сайта и генераторе клиента.

## Голосовой чат

Шлюз включает голосовой канал только при наличии переменной `LIVEKIT_CONFIG`
с путём к закрытому JSON-файлу `{"key":"<API key>","secret":"<API secret>"}`.
Ключи должны совпадать с конфигурацией LiveKit. В Logixy используется
LiveKit Server 1.14.1 (TCP 7881, UDP 7882 для WebRTC). HTTP API доступен
только на loopback:7880 на s2. Пример маршрута Nginx — `deploy/voice.nginx`. Не записывайте
URL голосового WebSocket в журнал: в запросе передаётся билет.

Для автозапуска скопируйте `deploy/livekit-network.conf` в
`~/.config/systemd/user/classic-livekit.service.d/network.conf`, заменив
`192.0.2.10` на локальный адрес интерфейса. После `systemctl --user daemon-reload`
и перезапуска служба дождётся адреса и проверит открытие RTC UDP-порта.

Для WebRTC за NAT используется coturn на том же сервере s2.
В `rtc.turn_servers` добавьте две записи для `signaling.logixy.net:3478`
с `protocol: udp` и `protocol: tcp`, `ttl: 600` и общим секретом coturn
в закрытом конфиге. Клиент получает только временные учётные данные.
В меню V после ошибки можно запросить новый билет без выхода из игры.
Укажите публичный IPv4 в `rtc.node_ip`: он должен совпадать с внешним
адресом в `external-ip` coturn, иначе Firefox отвергает ответы TURN.
При нескольких сетевых интерфейсах в Firefox доступен повтор с разрешением
микрофона. Временный поток отключён, не публикуется и закрывается после
попытки подключения.

После входа через Gravit браузер предлагает присоединиться. Удерживайте
**Ё** для передачи, **M** включает и выключает микрофон, **V** открывает меню. Голос доступен веб-игрокам.
Каждый мир получает свою комнату. Шлюз вычисляет список игроков в пределах
48 блоков по движениям и видимым сущностям; клиент управляет подписками
и пространственным звуком. Радиус слышимости не является границей доступа
к аудио внутри одной комнаты.

## Верстак

На геймпаде **A** берёт стопку, **X** кладёт один предмет. На телефоне
коснитесь стопки, затем удерживайте целевую ячейку 0,4 секунды.
