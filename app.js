const express = require('express');
const app = express();
const mysql = require('mysql2');
const QRCode = require('qrcode');
const puppeteer = require('puppeteer');
const { setIntervalAsync } = require('set-interval-async');
const axios = require('axios');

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
// ====== НАСТРОЙКА VK API ======
const VK_TOKEN = 'vk1.a.XMityxr8Yo27Cgqv5EKGIlXLn46k9wcxVKOkx1vMzBAziMKUolSFGeopP9FAxa3DaYvUut8iZEU4mC4u0oT_pj5jj-fv5F2E6fjl8RdrNgXT8gypdtjYaTrLBGd4GEBLBPrTU3ZL9iZVNFTv_x5DHew1YqWerREBJJczvke8GWNyvz8iFSk2AlqUB9DGahKl6QXKqhgC7CacgVnhwR58KA'; // Замени на свой защищённый ключ
const VK_API_VERSION = '5.131';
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
// ====== ФУНКЦИЯ ДЛЯ ПРОВЕРКИ СТРАНИЦЫ ВК ======
async function checkVKProfile(identifier) {
    let userId = identifier;
    
    if (identifier.includes('vk.com/') || identifier.includes('vkontakte.ru/')) {
        const match = identifier.match(/vk\.com\/(id)?([a-zA-Z0-9_]+)/);
        if (match) {
            userId = match[2];
        } else {
            return { error: 'Не удалось распознать ссылку' };
        }
    }

    try {
        const response = await axios.get('https://api.vk.com/method/users.get', {
            params: {
                user_ids: userId,
                fields: 'followers_count,sex,status,last_seen,has_mobile,has_photo,can_write_private_message,photo_max,online',
                access_token: VK_TOKEN,
                v: VK_API_VERSION
            }
        });

        const data = response.data;

        if (data.error) {
            return { error: `Ошибка VK API: ${data.error.error_msg}` };
        }

        if (!data.response || data.response.length === 0) {
            return { error: 'Пользователь не найден' };
        }

        const user = data.response[0];
        
        // Анализ на "фейковость"
        let score = 100;
        const reasons = [];

        if (!user.has_photo) {
            score -= 20;
            reasons.push('❌ Нет фото профиля (-20)');
        }
        if (!user.status || user.status.trim() === '') {
            score -= 10;
            reasons.push('❌ Не заполнен статус (-10)');
        }
        if (!user.followers_count || user.followers_count < 5) {
            score -= 15;
            reasons.push('❌ Мало подписчиков (менее 5) (-15)');
        }
        if (!user.has_mobile) {
            score -= 10;
            reasons.push('❌ Нет привязанного мобильного (-10)');
        }
        if (!user.sex || user.sex === 0) {
            score -= 5;
            reasons.push('❌ Не указан пол (-5)');
        }
        if (!user.can_write_private_message) {
            score -= 10;
            reasons.push('❌ Закрыты личные сообщения (-10)');
        }
        if (!user.photo_max) {
            score -= 15;
            reasons.push('❌ Нет фото (проверка photo_max) (-15)');
        }
        if (user.last_seen && user.last_seen.time) {
            const lastSeen = new Date(user.last_seen.time * 1000);
            const now = new Date();
            const daysDiff = (now - lastSeen) / (1000 * 60 * 60 * 24);
            if (daysDiff > 180) {
                score -= 10;
                reasons.push(`⚠️ Не заходил более 180 дней (${Math.round(daysDiff)} дней) (-10)`);
            }
        } else {
            score -= 5;
            reasons.push('⚠️ Нет данных о последнем визите (-5)');
        }

        score = Math.max(0, score);

        let verdict;
        if (score >= 70) verdict = '✅ Страница выглядит НАСТОЯЩЕЙ';
        else if (score >= 40) verdict = '⚠️ Страница ВЫЗЫВАЕТ СОМНЕНИЯ';
        else verdict = '❌ Страница похожа на ФЕЙК';

        const userInfo = `
📱 **Имя:** ${user.first_name} ${user.last_name}
🔗 **Ссылка:** https://vk.com/${user.screen_name || user.id}
👤 **ID:** ${user.id}
📊 **Подписчики:** ${user.followers_count || 0}
📱 **Мобильный:** ${user.has_mobile ? '✅ Да' : '❌ Нет'}
🖼️ **Фото:** ${user.has_photo ? '✅ Есть' : '❌ Нет'}
📝 **Статус:** ${user.status || 'Не указан'}
${user.online ? '🟢 **В сети сейчас**' : ''}
        `;

        return {
            verdict,
            score,
            reasons: reasons.length > 0 ? reasons : ['✅ Все проверки пройдены'],
            userInfo,
            user
        };

    } catch (error) {
        console.error('Ошибка при проверке VK:', error);
        return { error: 'Ошибка при обращении к VK API. Проверьте токен и попробуйте снова.' };
    }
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
        '/vk ссылка_или_id - проверить страницу ВК на фейковость\n' +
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
// Команда /vk — проверка страницы ВКонтакте на фейковость
bot.onText(/\/vk (.+)/, async (msg, match) => {
    updateUserLastMessage(msg.from.id);
    const chatId = msg.chat.id;
    const identifier = match[1].trim();

    await bot.sendMessage(chatId, '🔍 Проверяю страницу ВКонтакте, подождите...');

    const result = await checkVKProfile(identifier);

    if (result.error) {
        await bot.sendMessage(chatId, `❌ Ошибка: ${result.error}`);
        return;
    }

    let message = `📊 **РЕЗУЛЬТАТ ПРОВЕРКИ**\n\n`;
    message += `${result.verdict}\n`;
    message += `📈 **Рейтинг доверия:** ${result.score}%\n\n`;
    message += `📋 **Детали:**\n${result.userInfo}\n`;
    message += `📌 **Причины оценки:**\n${result.reasons.map(r => `• ${r}`).join('\n')}`;

    await bot.sendMessage(chatId, message, { parse_mode: 'Markdown' });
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