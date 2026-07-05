const express = require('express');
const app = express();
const mysql = require('mysql2');
const QRCode = require('qrcode');
const puppeteer = require('puppeteer');
const { setIntervalAsync } = require('set-interval-async');

// Настройка подключения к базе данных
const connection = mysql.createConnection({
    host: 'localhost',
    user: 'root',
    password: '',
    database: 'ChatBotTests'
});

connection.connect(function(err) {
    if (err) {
        console.error('Ошибка подключения к БД: ' + err.stack);
        return;
    }
    console.log('Подключено к БД с ID ' + connection.threadId);
});
// ====== ФУНКЦИЯ ДЛЯ ОБНОВЛЕНИЯ lastMessage ======
function updateUserLastMessage(userId) {
    const today = new Date().toISOString().split('T')[0]; // YYYY-MM-DD
    const query = `
        INSERT INTO Users (id, lastMessage) VALUES (?, ?)
        ON DUPLICATE KEY UPDATE lastMessage = VALUES(lastMessage)
    `;
    connection.query(query, [userId, today], (err) => {
        if (err) {
            console.error('Ошибка обновления lastMessage для пользователя', userId, ':', err);
        }
    });
}

// ====== СТАРЫЕ МАРШРУТЫ ======
app.get('/static', function(request, response) {
    response.json({ header: "Hello", body: "Octagon NodeJS Test" });
});

app.get('/dynamic', function(request, response) {
    const a = request.query.a;
    const b = request.query.b;
    const c = request.query.c;
    if (a === undefined || b === undefined || c === undefined ||
        isNaN(a) || isNaN(b) || isNaN(c)) {
        return response.json({ header: "Error" });
    }
    const numA = Number(a);
    const numB = Number(b);
    const numC = Number(c);
    const result = (numA * numB * numC) / 3;
    response.json({ header: "Calculated", body: String(result) });
});

// ====== НОВЫЕ МАРШРУТЫ С ИСПРАВЛЕНИЕМ ======

// 1. ПОЛУЧИТЬ ВСЕ ЭЛЕМЕНТЫ (GET)
app.get('/getAllItems', function(request, response) {
    console.log('GET /getAllItems выполняется');
    const query = 'SELECT * FROM Items';
    connection.query(query, function(err, results) {
        if (err) {
            console.error('Ошибка SELECT:', err);
            return response.json(null);
        }
        console.log('Успешно получено записей:', results.length);
        response.json(results);
    });
});

// 2. ДОБАВИТЬ ЭЛЕМЕНТ (POST) — исправлено экранирование `desc`
app.post('/addItem', function(request, response) {
    console.log('POST /addItem, параметры:', request.query);
    const name = request.query.name;
    const desc = request.query.desc;

    if (!name || !desc) {
        console.log('Ошибка: отсутствуют name или desc');
        return response.json(null);
    }

    // ОБРАТИТЕ ВНИМАНИЕ: `desc` обёрнут в обратные кавычки
    const query = 'INSERT INTO Items (name, `desc`) VALUES (?, ?)';
    connection.query(query, [name, desc], function(err, result) {
        if (err) {
            console.error('Ошибка INSERT:', err);
            return response.json(null);
        }
        console.log('Вставлено, новый id:', result.insertId);
        response.json({
            id: result.insertId,
            name: name,
            desc: desc
        });
    });
});

// 3. УДАЛИТЬ ЭЛЕМЕНТ (POST)
app.post('/deleteItem', function(request, response) {
    console.log('POST /deleteItem, параметры:', request.query);
    const id = request.query.id;

    if (!id || isNaN(id)) {
        console.log('Ошибка: невалидный id');
        return response.json(null);
    }

    const findQuery = 'SELECT * FROM Items WHERE id = ?';
    connection.query(findQuery, [id], function(err, results) {
        if (err) {
            console.error('Ошибка SELECT при удалении:', err);
            return response.json(null);
        }
        if (results.length === 0) {
            console.log('Объект с id', id, 'не найден');
            return response.json({});
        }

        const deleteQuery = 'DELETE FROM Items WHERE id = ?';
        connection.query(deleteQuery, [id], function(err, result) {
            if (err) {
                console.error('Ошибка DELETE:', err);
                return response.json(null);
            }
            console.log('Удалён объект с id', id);
            response.json({});
        });
    });
});

// 4. ОБНОВИТЬ ЭЛЕМЕНТ (POST) — исправлено экранирование `desc`
app.post('/updateItem', function(request, response) {
    console.log('POST /updateItem, параметры:', request.query);
    const id = request.query.id;
    const name = request.query.name;
    const desc = request.query.desc;

    if (!id || isNaN(id) || !name || !desc) {
        console.log('Ошибка: невалидные параметры для update');
        return response.json(null);
    }

    const findQuery = 'SELECT * FROM Items WHERE id = ?';
    connection.query(findQuery, [id], function(err, results) {
        if (err) {
            console.error('Ошибка SELECT при обновлении:', err);
            return response.json(null);
        }
        if (results.length === 0) {
            console.log('Объект с id', id, 'не найден для обновления');
            return response.json({});
        }

        // ОБРАТИТЕ ВНИМАНИЕ: `desc` обёрнут в обратные кавычки
        const updateQuery = 'UPDATE Items SET name = ?, `desc` = ? WHERE id = ?';
        connection.query(updateQuery, [name, desc, id], function(err, result) {
            if (err) {
                console.error('Ошибка UPDATE:', err);
                return response.json(null);
            }
            console.log('Обновлён объект с id', id);
            response.json({
                id: Number(id),
                name: name,
                desc: desc
            });
        });
    });
});

// Запуск сервера
// ====== КОД ДЛЯ TELEGRAM-БОТА ======

// 1. Подключаем библиотеку
const TelegramBot = require('node-telegram-bot-api');

// 2. Вставь сюда токен, который ты получил от @BotFather
// ВНИМАНИЕ: Замени 'YOUR_TELEGRAM_BOT_TOKEN' на свой реальный токен!
const token = '8908468520:AAGOD7c-wXdYjN0p4xj__yRZg02_0VegJMc';

// 3. Создаем экземпляр бота. 'polling: true' означает, что бот будет
// постоянно опрашивать Telegram на наличие новых сообщений[reference:13].
const bot = new TelegramBot(token, { polling: true });

// 4. Обработчик команды /start
// Когда пользователь впервые открывает бота или пишет /start,
// срабатывает этот код[reference:14][reference:15].
bot.onText(/\/start/, (msg) => {
    // msg — это объект с информацией о сообщении и о пользователе[reference:16]
    updateUserLastMessage(msg.from.id);
    const chatId = msg.chat.id; // Получаем уникальный ID чата с пользователем[reference:17]

    // Отправляем приветственное сообщение
    bot.sendMessage(chatId, 'Привет, октагон!');
});

// 5. Обработчик любого текстового сообщения (для надежности)
// Если пользователь напишет что-то другое, бот тоже ответит
// Команда /help — список команд
bot.onText(/\/help/, (msg) => {
    updateUserLastMessage(msg.from.id);
    const helpText =
        'Доступные команды:\n' +
        '/help - показать список команд\n' +
        '/site - ссылка на сайт Октагон\n' +
        '/creator - информация о создателе\n' +
        '/randomItem - случайный предмет из БД\n' +
        '/deleteItem ID - удалить предмет по ID\n' +
        '/getItemByID ID - получить предмет по ID' +
        '!qr текст - создать QR-код из текста или ссылки\n' +
        '!webscr URL - сделать скриншот веб-страницы' ;
    bot.sendMessage(msg.chat.id, helpText);
});

// Команда /site — ссылка на сайт Октагона
bot.onText(/\/site/, (msg) => {
    updateUserLastMessage(msg.from.id);
    const chatId = msg.chat.id;
    bot.sendMessage(chatId, 'https://octagon.ru');
});

// Команда /creator — информация о создателе
bot.onText(/\/creator/, (msg) => {
    updateUserLastMessage(msg.from.id);
    const chatId = msg.chat.id;
    bot.sendMessage(chatId, 'Создатель: Gusev Denis'); // замени на своё ФИО
});
// Команда /randomItem – случайный предмет из БД
bot.onText(/\/randomItem/, (msg) => {
    updateUserLastMessage(msg.from.id);
    const chatId = msg.chat.id;
    const query = 'SELECT * FROM Items ORDER BY RAND() LIMIT 1';
    connection.query(query, (err, results) => {
        if (err) {
            console.error('Ошибка SELECT random:', err);
            bot.sendMessage(chatId, 'Ошибка при получении случайного предмета');
            return;
        }
        if (results.length === 0) {
            bot.sendMessage(chatId, 'В базе данных пока нет предметов');
            return;
        }
        const item = results[0];
        const message = `(${item.id}) - ${item.name}: ${item.desc}`;
        bot.sendMessage(chatId, message);
    });
});
// Команда /deleteItem ID – удалить предмет по ID
bot.onText(/\/deleteItem (.+)/, (msg, match) => {
    updateUserLastMessage(msg.from.id);
    const chatId = msg.chat.id;
    const id = parseInt(match[1], 10);
    if (isNaN(id)) {
        bot.sendMessage(chatId, 'Ошибка: ID должен быть числом');
        return;
    }

    // Проверяем, существует ли запись
    const findQuery = 'SELECT * FROM Items WHERE id = ?';
    connection.query(findQuery, [id], (err, results) => {
        if (err) {
            console.error('Ошибка SELECT для удаления:', err);
            bot.sendMessage(chatId, 'Ошибка при проверке существования записи');
            return;
        }
        if (results.length === 0) {
            bot.sendMessage(chatId, 'Ошибка: предмет с таким ID не найден');
            return;
        }

        // Удаляем
        const deleteQuery = 'DELETE FROM Items WHERE id = ?';
        connection.query(deleteQuery, [id], (err, result) => {
            if (err) {
                console.error('Ошибка DELETE:', err);
                bot.sendMessage(chatId, 'Ошибка при удалении');
                return;
            }
            bot.sendMessage(chatId, 'Удачно');
        });
    });
});
// Команда /getItemByID ID – получить предмет по ID
bot.onText(/\/getItemByID (.+)/, (msg, match) => {
    updateUserLastMessage(msg.from.id);
    const chatId = msg.chat.id;
    const id = parseInt(match[1], 10);
    if (isNaN(id)) {
        bot.sendMessage(chatId, 'Ошибка: ID должен быть числом');
        return;
    }

    const query = 'SELECT * FROM Items WHERE id = ?';
    connection.query(query, [id], (err, results) => {
        if (err) {
            console.error('Ошибка SELECT по ID:', err);
            bot.sendMessage(chatId, 'Ошибка при получении предмета');
            return;
        }
        if (results.length === 0) {
            bot.sendMessage(chatId, 'Ошибка: предмет с таким ID не найден');
            return;
        }
        const item = results[0];
        const message = `(${item.id}) - ${item.name}: ${item.desc}`;
        bot.sendMessage(chatId, message);
    });
});
// Команда !qr — генерация QR-кода
bot.onText(/!qr (.+)/, async (msg, match) => {
    updateUserLastMessage(msg.from.id);
    const chatId = msg.chat.id;
    const text = match[1];

    try {
        const qrBuffer = await QRCode.toBuffer(text);
        await bot.sendPhoto(chatId, qrBuffer, {
            caption: `✅ QR-код для: "${text}"`
        });
    } catch (error) {
        console.error('Ошибка при генерации QR-кода:', error);
        bot.sendMessage(chatId, '❌ Не удалось создать QR-код. Проверьте текст и попробуйте снова.');
    }
});
// Команда !webscr — создание скриншота сайта
bot.onText(/!webscr (.+)/, async (msg, match) => {
    updateUserLastMessage(msg.from.id);
    const chatId = msg.chat.id;
    let url = match[1];

    if (!url.startsWith('http://') && !url.startsWith('https://')) {
        url = 'http://' + url;
    }

    try {
        new URL(url);
    } catch (_) {
        bot.sendMessage(chatId, '❌ Пожалуйста, отправьте корректный веб-адрес. Например: !webscr example.com');
        return;
    }

    await bot.sendMessage(chatId, '⏳ Делаю скриншот, подождите...');

    let browser = null;
    try {
        browser = await puppeteer.launch({
            headless: true,
            args: ['--no-sandbox', '--disable-setuid-sandbox']
        });
        const page = await browser.newPage();
        await page.setViewport({ width: 1280, height: 720 });
        await page.goto(url, { waitUntil: 'networkidle2' });
        const screenshotBuffer = await page.screenshot({ fullPage: false });
        await browser.close();

        await bot.sendPhoto(chatId, screenshotBuffer, {
            caption: `✅ Скриншот для: ${url}`
        });

    } catch (error) {
        console.error('Ошибка при создании скриншота:', error);
        if (browser) await browser.close();
        bot.sendMessage(chatId, '❌ Не удалось сделать скриншот. Проверьте, доступен ли сайт, и попробуйте снова.');
    }
});
bot.on('message', (msg) => {
    updateUserLastMessage(msg.from.id);
    const chatId = msg.chat.id;
    // Если это не команда /start, отправляем приветствие
    // Это условие нужно, чтобы не дублировать ответ на /start
    if (msg.text && !msg.text.startsWith('/start')) {
        bot.sendMessage(chatId, 'Привет, октагон!');
    }
});

console.log('Telegram бот запущен и слушает сообщения...');
// ====== ТАЙМЕР ДЛЯ ПРОВЕРКИ АКТИВНОСТИ ПОЛЬЗОВАТЕЛЕЙ ======

async function checkInactiveUsers() {
    console.log('🕐 Запущена проверка неактивных пользователей...');

    const twoDaysAgo = new Date();
    twoDaysAgo.setDate(twoDaysAgo.getDate() - 2);
    const twoDaysAgoStr = twoDaysAgo.toISOString().split('T')[0];

    const query = 'SELECT id FROM Users WHERE lastMessage <= ?';
    connection.query(query, [twoDaysAgoStr], (err, results) => {
        if (err) {
            console.error('Ошибка при поиске неактивных пользователей:', err);
            return;
        }

        console.log(`Найдено ${results.length} неактивных пользователей`);

        results.forEach((user) => {
            const userId = user.id;
            const randomQuery = 'SELECT * FROM Items ORDER BY RAND() LIMIT 1';
            connection.query(randomQuery, (err, items) => {
                if (err) {
                    console.error('Ошибка при получении случайного предмета для пользователя', userId, ':', err);
                    return;
                }
                if (items.length === 0) {
                    console.log('Нет предметов в базе данных для отправки пользователю', userId);
                    return;
                }
                const item = items[0];
                const message = `(${item.id}) - ${item.name}: ${item.desc}`;
                bot.sendMessage(userId, message)
                    .then(() => {
                        console.log(`✅ Отправлен randomItem пользователю ${userId}`);
                    })
                    .catch((err) => {
                        console.error(`❌ Не удалось отправить сообщение пользователю ${userId}:`, err);
                    });
            });
        });
    });
}

async function scheduleDailyTask() {
    const now = new Date();
    const target = new Date(now);
    target.setHours(13, 0, 0, 0);
    if (now > target) {
        target.setDate(target.getDate() + 1);
    }
    const msUntilTarget = target - now;
    console.log(`⏳ Первый запуск проверки через ${Math.round(msUntilTarget / 60000)} минут (в 13:00 МСК)`);

    setTimeout(() => {
        checkInactiveUsers();
        setIntervalAsync(checkInactiveUsers, 24 * 60 * 60 * 1000);
    }, msUntilTarget);
}

scheduleDailyTask();
app.listen(3000, function() {
    console.log('Сервер запущен на http://localhost:3000');
});