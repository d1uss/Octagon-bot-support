const express = require('express');
const app = express();
const mysql = require('mysql2');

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
    const chatId = msg.chat.id; // Получаем уникальный ID чата с пользователем[reference:17]

    // Отправляем приветственное сообщение
    bot.sendMessage(chatId, 'Привет, октагон!');
});

// 5. Обработчик любого текстового сообщения (для надежности)
// Если пользователь напишет что-то другое, бот тоже ответит
// Команда /help — список команд
bot.onText(/\/help/, (msg) => {
    const chatId = msg.chat.id;
    const helpText = 
        'Доступные команды:\n' +
        '/help - показать список команд\n' +
        '/site - ссылка на сайт Октагон\n' +
        '/creator - информация о создателе';
    bot.sendMessage(chatId, helpText);
});

// Команда /site — ссылка на сайт Октагона
bot.onText(/\/site/, (msg) => {
    const chatId = msg.chat.id;
    bot.sendMessage(chatId, 'https://octagon.ru');
});

// Команда /creator — информация о создателе
bot.onText(/\/creator/, (msg) => {
    const chatId = msg.chat.id;
    bot.sendMessage(chatId, 'Создатель: Gusev Denis'); // замени на своё ФИО
});
bot.on('message', (msg) => {
    const chatId = msg.chat.id;
    // Если это не команда /start, отправляем приветствие
    // Это условие нужно, чтобы не дублировать ответ на /start
    if (msg.text && !msg.text.startsWith('/start')) {
        bot.sendMessage(chatId, 'Привет, октагон!');
    }
});

console.log('Telegram бот запущен и слушает сообщения...');
app.listen(3000, function() {
    console.log('Сервер запущен на http://localhost:3000');
});