const express = require('express');
const app = express();
const mysql = require('mysql2');
const QRCode = require('qrcode');
const puppeteer = require('puppeteer');
const { setIntervalAsync } = require('set-interval-async');
const axios = require('axios');
const TelegramBot = require('node-telegram-bot-api');
const cron = require('node-cron');
const { SocksProxyAgent } = require('socks-proxy-agent');

// =============================================
// 1. ПОДКЛЮЧЕНИЕ К БАЗЕ ДАННЫХ
// =============================================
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

// Обёртка для промисов
const query = (sql, params) => connection.promise().query(sql, params);

// =============================================
// 2. ХРАНИЛИЩЕ СОСТОЯНИЙ
// =============================================
const userStates = {};

function getState(userId) {
    if (!userStates[userId]) userStates[userId] = { step: 'main', data: {} };
    return userStates[userId];
}
function setState(userId, step, data = {}) {
    userStates[userId] = { step, data };
}
function clearState(userId) {
    delete userStates[userId];
}

// =============================================
// 3. ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ ДЛЯ БД
// =============================================
async function saveUser(userData) {
    await query(
        `INSERT INTO users (user_id, username, first_name, last_name)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
             username = VALUES(username),
             first_name = VALUES(first_name),
             last_name = VALUES(last_name)`,
        [userData.id, userData.username || null, userData.first_name, userData.last_name || null]
    );
    await query(
        `INSERT IGNORE INTO user_settings (user_id, notifications_enabled, preferred_input)
         VALUES (?, TRUE, 'buttons')`,
        [userData.id]
    );
}

async function getGroupMember(userId) {
    const [rows] = await query('SELECT * FROM group_members WHERE user_id = ? LIMIT 1', [userId]);
    return rows.length ? rows[0] : null;
}

async function getUserGroups(userId) {
    const [rows] = await query(
        'SELECT g.*, gm.role FROM group_members gm JOIN groups g ON gm.group_id = g.id WHERE gm.user_id = ?',
        [userId]
    );
    return rows;
}

async function isCurator(userId, groupId) {
    const [rows] = await query('SELECT role FROM group_members WHERE user_id = ? AND group_id = ?', [userId, groupId]);
    return rows.length && (rows[0].role === 'curator' || rows[0].role === 'admin');
}

async function isAdmin(userId, groupId) {
    const [rows] = await query('SELECT role FROM group_members WHERE user_id = ? AND group_id = ?', [userId, groupId]);
    return rows.length && rows[0].role === 'admin';
}

async function saveTask(creatorId, groupId, subjectId, title, description, deadline, isForAll) {
    const [result] = await query(
        `INSERT INTO tasks (group_id, subject_id, creator_id, title, description, deadline, is_for_all)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [groupId, subjectId, creatorId, title, description, deadline, isForAll]
    );
    return result.insertId;
}

async function getUserSettings(userId) {
    const [rows] = await query('SELECT * FROM user_settings WHERE user_id = ?', [userId]);
    if (rows.length) return rows[0];
    return { notifications_enabled: true, preferred_input: 'buttons' };
}

async function updateUserSetting(userId, key, value) {
    await query(`UPDATE user_settings SET ${key} = ? WHERE user_id = ?`, [value, userId]);
}

// =============================================
// 4. ОБНОВЛЕНИЕ ДАТЫ ПОСЛЕДНЕГО СООБЩЕНИЯ
// =============================================
function updateUserLastMessage(userId) {
    const today = new Date().toISOString().split('T')[0];
    connection.query(
        'UPDATE users SET last_message = ? WHERE user_id = ?',
        [today, userId],
        (err) => { if (err) console.error('Ошибка обновления last_message:', err); }
    );
}

// =============================================
// 5. НАСТРОЙКА VK API (задание 9)
// =============================================
const VK_TOKEN = 'vk1.a.XMityxr8Yo27Cgqv5EKGIlXLn46k9wcxVKOkx1vMzBAziMKUolSFGeopP9FAxa3DaYvUut8iZEU4mC4u0oT_pj5jj-fv5F2E6fjl8RdrNgXT8gypdtjYaTrLBGd4GEBLBPrTU3ZL9iZVNFTv_x5DHew1YqWerREBJJczvke8GWNyvz8iFSk2AlqUB9DGahKl6QXKqhgC7CacgVnhwR58KA';
const VK_API_VERSION = '5.131';

async function checkVKProfile(identifier) {
    let userId = identifier;
    if (identifier.includes('vk.com/') || identifier.includes('vkontakte.ru/')) {
        const match = identifier.match(/vk\.com\/(id)?([a-zA-Z0-9_]+)/);
        if (match) userId = match[2];
        else return { error: 'Не удалось распознать ссылку' };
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
        if (data.error) return { error: `Ошибка VK API: ${data.error.error_msg}` };
        if (!data.response || data.response.length === 0) return { error: 'Пользователь не найден' };
        const user = data.response[0];
        let score = 100;
        const reasons = [];
        if (!user.has_photo) { score -= 20; reasons.push('❌ Нет фото профиля (-20)'); }
        if (!user.status || user.status.trim() === '') { score -= 10; reasons.push('❌ Не заполнен статус (-10)'); }
        if (!user.followers_count || user.followers_count < 5) { score -= 15; reasons.push('❌ Мало подписчиков (менее 5) (-15)'); }
        if (!user.has_mobile) { score -= 10; reasons.push('❌ Нет привязанного мобильного (-10)'); }
        if (!user.sex || user.sex === 0) { score -= 5; reasons.push('❌ Не указан пол (-5)'); }
        if (!user.can_write_private_message) { score -= 10; reasons.push('❌ Закрыты личные сообщения (-10)'); }
        if (!user.photo_max) { score -= 15; reasons.push('❌ Нет фото (проверка photo_max) (-15)'); }
        if (user.last_seen && user.last_seen.time) {
            const daysDiff = (Date.now() - user.last_seen.time * 1000) / (1000 * 60 * 60 * 24);
            if (daysDiff > 180) {
                score -= 10;
                reasons.push(`⚠️ Не заходил более 180 дней (${Math.round(daysDiff)} дней) (-10)`);
            }
        } else {
            score -= 5;
            reasons.push('⚠️ Нет данных о последнем визите (-5)');
        }
        score = Math.max(0, score);
        let verdict = score >= 70 ? '✅ Страница выглядит НАСТОЯЩЕЙ' : score >= 40 ? '⚠️ Страница ВЫЗЫВАЕТ СОМНЕНИЯ' : '❌ Страница похожа на ФЕЙК';
        const userInfo = `
📱 **Имя:** ${user.first_name} ${user.last_name}
🔗 **Ссылка:** https://vk.com/${user.screen_name || user.id}
👤 **ID:** ${user.id}
📊 **Подписчики:** ${user.followers_count || 0}
📱 **Мобильный:** ${user.has_mobile ? '✅ Да' : '❌ Нет'}
🖼️ **Фото:** ${user.has_photo ? '✅ Есть' : '❌ Нет'}
📝 **Статус:** ${user.status || 'Не указан'}
${user.online ? '🟢 **В сети сейчас**' : ''}`;
        return { verdict, score, reasons: reasons.length ? reasons : ['✅ Все проверки пройдены'], userInfo, user };
    } catch (error) {
        console.error('Ошибка при проверке VK:', error);
        return { error: 'Ошибка при обращении к VK API. Проверьте токен и попробуйте снова.' };
    }
}

// =============================================
// 6. СТАРЫЕ МАРШРУТЫ EXPRESS (задания 1-3)
// =============================================
app.get('/static', (req, res) => res.json({ header: "Hello", body: "Octagon NodeJS Test" }));
app.get('/dynamic', (req, res) => {
    const { a, b, c } = req.query;
    if (a === undefined || b === undefined || c === undefined || isNaN(a) || isNaN(b) || isNaN(c))
        return res.json({ header: "Error" });
    res.json({ header: "Calculated", body: String((Number(a)*Number(b)*Number(c))/3) });
});

app.get('/getAllItems', (req, res) => {
    connection.query('SELECT * FROM Items', (err, results) => {
        if (err) return res.json(null);
        res.json(results);
    });
});

app.post('/addItem', (req, res) => {
    const { name, desc } = req.query;
    if (!name || !desc) return res.json(null);
    connection.query('INSERT INTO Items (name, `desc`) VALUES (?, ?)', [name, desc], (err, result) => {
        if (err) return res.json(null);
        res.json({ id: result.insertId, name, desc });
    });
});

app.post('/deleteItem', (req, res) => {
    const id = req.query.id;
    if (!id || isNaN(id)) return res.json(null);
    connection.query('SELECT * FROM Items WHERE id = ?', [id], (err, results) => {
        if (err || results.length === 0) return res.json({});
        connection.query('DELETE FROM Items WHERE id = ?', [id], (err2, result) => {
            if (err2) return res.json(null);
            res.json({});
        });
    });
});

app.post('/updateItem', (req, res) => {
    const { id, name, desc } = req.query;
    if (!id || isNaN(id) || !name || !desc) return res.json(null);
    connection.query('SELECT * FROM Items WHERE id = ?', [id], (err, results) => {
        if (err || results.length === 0) return res.json({});
        connection.query('UPDATE Items SET name = ?, `desc` = ? WHERE id = ?', [name, desc, id], (err2, result) => {
            if (err2) return res.json(null);
            res.json({ id: Number(id), name, desc });
        });
    });
});

// =============================================
// 7. НАСТРОЙКА TELEGRAM-БОТА (прокси SOCKS5)
// =============================================
const token = '8908468520:AAGOD7c-wXdYjN0p4xj__yRZg02_0VegJMc';
const proxyAgent = new SocksProxyAgent('socks5://127.0.0.1:1080');

const bot = new TelegramBot(token, {
    polling: true,
    request: { agent: proxyAgent }
});

// =============================================
// 8. ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ ИНТЕРФЕЙСА
// =============================================
const ITEMS_PER_PAGE = 5;

// Генерация картинки задач
async function generateTasksImage(tasks, title = '📋 Список задач') {
    if (!tasks || tasks.length === 0) return null;
    const html = `
    <html>
    <head><meta charset="utf-8"><style>
        body { font-family: Arial, sans-serif; background: #f5f5f5; padding: 20px; }
        .container { max-width: 800px; margin: 0 auto; background: white; padding: 20px; border-radius: 10px; box-shadow: 0 2px 10px rgba(0,0,0,0.1); }
        h1 { color: #2c3e50; text-align: center; }
        .task { border-bottom: 1px solid #eee; padding: 12px 0; }
        .task:last-child { border-bottom: none; }
        .task-title { font-size: 18px; font-weight: bold; color: #2980b9; }
        .task-meta { color: #7f8c8d; font-size: 14px; margin-top: 5px; }
        .task-deadline { color: #e74c3c; font-weight: bold; }
        .task-subject { background: #ecf0f1; padding: 2px 8px; border-radius: 12px; display: inline-block; }
    </style></head>
    <body>
    <div class="container">
        <h1>${title}</h1>
        ${tasks.map(t => `
            <div class="task">
                <div class="task-title">${t.title}</div>
                <div class="task-meta">
                    <span class="task-subject">${t.subject_name}</span>
                    <span class="task-deadline">Дедлайн: ${new Date(t.deadline).toLocaleDateString('ru-RU')}</span>
                    ${t.is_for_all ? '👥 Общая' : '👤 Личная'}
                </div>
            </div>
        `).join('')}
    </div>
    </body>
    </html>`;
    const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage();
    await page.setContent(html);
    await page.setViewport({ width: 600, height: 100 + tasks.length * 80 });
    const screenshot = await page.screenshot({ fullPage: true });
    await browser.close();
    return screenshot;
}

async function showGroupList(chatId, page) {
    const [groups] = await query('SELECT id, name FROM groups ORDER BY name LIMIT ? OFFSET ?', [ITEMS_PER_PAGE, page * ITEMS_PER_PAGE]);
    const [total] = await query('SELECT COUNT(*) as count FROM groups');
    const totalPages = Math.ceil(total[0].count / ITEMS_PER_PAGE);

    const keyboard = { inline_keyboard: [] };
    groups.forEach(g => keyboard.inline_keyboard.push([{ text: g.name, callback_data: `select_group_${g.id}` }]));
    const navRow = [];
    if (page > 0) navRow.push({ text: '⬅️ Назад', callback_data: `groups_page_${page-1}` });
    if (page < totalPages-1) navRow.push({ text: '➡️ Вперед', callback_data: `groups_page_${page+1}` });
    if (navRow.length) keyboard.inline_keyboard.push(navRow);
    keyboard.inline_keyboard.push([{ text: '➕ Добавить группу', callback_data: 'add_group' }]);
    await bot.sendMessage(chatId, '📚 Выберите вашу группу:', { reply_markup: keyboard });
}

async function showGroupMenu(chatId, groupId) {
    const userId = (await bot.getChat(chatId)).id;
    const keyboard = { inline_keyboard: [] };
    keyboard.inline_keyboard.push([
        { text: '📋 Задачи', callback_data: `tasks_${groupId}` },
        { text: '➕ Добавить задачу', callback_data: `add_task_${groupId}` }
    ]);
    keyboard.inline_keyboard.push([
        { text: '✅ Отметить выполненной', callback_data: `complete_task_${groupId}` },
        { text: '📅 Расписание', callback_data: `schedule_${groupId}` }
    ]);

    const isCur = await isCurator(userId, groupId);
    if (isCur) {
        keyboard.inline_keyboard.push([
            { text: '📢 Уведомить группу', callback_data: `notify_group_${groupId}` },
            { text: '📝 Редакт. расписание', callback_data: `edit_schedule_${groupId}` }
        ]);
    }
    keyboard.inline_keyboard.push([
        { text: '⚙️ Настройки', callback_data: `settings_${groupId}` },
        { text: '🚪 Сменить группу', callback_data: 'change_group' }
    ]);
    await bot.sendMessage(chatId, '🏠 Главное меню:', { reply_markup: keyboard });
}

async function showTasks(chatId, groupId, page) {
    const userId = (await bot.getChat(chatId)).id;
    const [tasks] = await query(
        `SELECT t.*, s.name as subject_name FROM tasks t JOIN subjects s ON t.subject_id = s.id
         WHERE t.group_id = ? AND (t.is_for_all = 1 OR t.creator_id = ?) AND t.status = 'pending'
         ORDER BY t.deadline ASC LIMIT ? OFFSET ?`,
        [groupId, userId, ITEMS_PER_PAGE, page * ITEMS_PER_PAGE]
    );
    const [total] = await query(
        `SELECT COUNT(*) as count FROM tasks t
         WHERE t.group_id = ? AND (t.is_for_all = 1 OR t.creator_id = ?) AND t.status = 'pending'`,
        [groupId, userId]
    );
    const totalPages = Math.ceil(total[0].count / ITEMS_PER_PAGE);
    if (tasks.length === 0) {
        await bot.sendMessage(chatId, '📭 Задач нет.');
        return;
    }

    const settings = await getUserSettings(userId);
    if (settings.preferred_input === 'buttons') {
        let reply = '📋 *Список задач (ближайшие сверху):*\n\n';
        tasks.forEach(t => {
            reply += `📌 *${t.title}*\n📚 ${t.subject_name}\n📅 ${new Date(t.deadline).toLocaleDateString('ru-RU')}\n${t.is_for_all ? '📢 Общая' : '👤 Личная'}\n\n`;
        });
        const keyboard = { inline_keyboard: [] };
        const navRow = [];
        if (page > 0) navRow.push({ text: '⬅️ Назад', callback_data: `tasks_page_${groupId}_${page-1}` });
        if (page < totalPages-1) navRow.push({ text: '➡️ Вперед', callback_data: `tasks_page_${groupId}_${page+1}` });
        if (navRow.length) keyboard.inline_keyboard.push(navRow);
        keyboard.inline_keyboard.push([{ text: '🔙 Назад в меню', callback_data: `back_to_menu_${groupId}` }]);
        await bot.sendMessage(chatId, reply, { parse_mode: 'Markdown', reply_markup: keyboard });
    } else {
        const image = await generateTasksImage(tasks, '📋 Ваши задачи');
        if (image) {
            await bot.sendPhoto(chatId, image, { caption: '📋 Список задач (ближайшие сверху)' });
        } else {
            await bot.sendMessage(chatId, '📭 Не удалось сгенерировать изображение.');
        }
    }
}

async function showSubjectsForTask(chatId, groupId) {
    const [subjects] = await query('SELECT id, name FROM subjects WHERE group_id = ?', [groupId]);
    const keyboard = { inline_keyboard: [] };
    subjects.forEach(s => keyboard.inline_keyboard.push([{ text: s.name, callback_data: `task_subject_${s.id}` }]));
    keyboard.inline_keyboard.push([{ text: '➕ Добавить предмет', callback_data: 'task_new_subject' }]);
    keyboard.inline_keyboard.push([{ text: '❌ Отмена', callback_data: 'cancel_action' }]);
    await bot.sendMessage(chatId, '📚 Выберите предмет для задачи:', { reply_markup: keyboard });
}

async function showSchedule(chatId, groupId) {
    const today = new Date().getDay();
    const dayOfWeek = today === 0 ? 7 : today;
    const [rows] = await query(
        `SELECT s.*, sub.name as subject_name
         FROM schedule s JOIN subjects sub ON s.subject_id = sub.id
         WHERE s.group_id = ? AND s.day_of_week = ?
         ORDER BY s.start_time`,
        [groupId, dayOfWeek]
    );
    if (rows.length === 0) {
        await bot.sendMessage(chatId, '📭 На сегодня занятий нет.');
        return;
    }
    let reply = `📅 *Расписание на ${['ПН','ВТ','СР','ЧТ','ПТ','СБ','ВС'][dayOfWeek-1]}*\n\n`;
    rows.forEach(r => {
        reply += `🕒 ${r.start_time.slice(0,5)} - ${r.end_time.slice(0,5)}\n`;
        reply += `📚 ${r.subject_name}\n`;
        if (r.teacher) reply += `👨‍🏫 ${r.teacher}\n`;
        reply += '\n';
    });
    await bot.sendMessage(chatId, reply, { parse_mode: 'Markdown' });
}

async function editScheduleMenu(chatId, groupId) {
    const [subjects] = await query('SELECT id, name FROM subjects WHERE group_id = ?', [groupId]);
    if (subjects.length === 0) {
        await bot.sendMessage(chatId, '❌ Сначала добавьте предметы.');
        return;
    }
    const keyboard = { inline_keyboard: [] };
    subjects.forEach(s => keyboard.inline_keyboard.push([{ text: s.name, callback_data: `schedule_subject_${s.id}` }]));
    keyboard.inline_keyboard.push([{ text: '🔙 Назад', callback_data: `back_to_menu_${groupId}` }]);
    await bot.sendMessage(chatId, '📚 Выберите предмет для добавления занятия:', { reply_markup: keyboard });
}

async function showSettings(chatId, userId, groupId) {
    const settings = await getUserSettings(userId);
    const notifText = settings.notifications_enabled ? '✅ Включены' : '❌ Отключены';
    const inputText = settings.preferred_input === 'buttons' ? 'Кнопки' : 'Текст';
    const keyboard = {
        inline_keyboard: [
            [{ text: `🔔 Уведомления: ${notifText}`, callback_data: `toggle_notif` }],
            [{ text: `📥 Способ ввода: ${inputText}`, callback_data: `toggle_input` }],
            [{ text: '🔙 Назад', callback_data: `back_to_menu_${groupId}` }]
        ]
    };
    await bot.sendMessage(chatId, '⚙️ *Настройки*', { parse_mode: 'Markdown', reply_markup: keyboard });
}

// =============================================
// 9. ОБРАБОТЧИКИ КОМАНД
// =============================================
bot.onText(/\/start/, async (msg) => {
    const userId = msg.from.id, chatId = msg.chat.id;
    await saveUser(msg.from);
    const member = await getGroupMember(userId);
    if (member) {
        clearState(userId);
        await showGroupMenu(chatId, member.group_id);
    } else {
        setState(userId, 'choosing_group');
        await showGroupList(chatId, 0);
    }
});

bot.onText(/\/help/, (msg) => {
    const helpText =
        'Доступные команды:\n' +
        '/start - главное меню\n' +
        '/help - справка\n' +
        '/site - сайт Октагон\n' +
        '/creator - создатель\n' +
        '/randomItem - случайный предмет\n' +
        '/deleteItem ID - удалить предмет\n' +
        '/getItemByID ID - получить предмет\n' +
        '!qr текст - QR-код\n' +
        '/vk ссылка - проверить ВК\n' +
        '!webscr URL - скриншот\n' +
        '/admin_panel - админ-панель';
    bot.sendMessage(msg.chat.id, helpText);
});

bot.onText(/\/site/, (msg) => {
    updateUserLastMessage(msg.from.id);
    bot.sendMessage(msg.chat.id, 'https://octagon.ru');
});

bot.onText(/\/creator/, (msg) => {
    updateUserLastMessage(msg.from.id);
    bot.sendMessage(msg.chat.id, 'Создатель: Gusev Denis');
});

bot.onText(/\/randomItem/, (msg) => {
    updateUserLastMessage(msg.from.id);
    const chatId = msg.chat.id;
    connection.query('SELECT * FROM Items ORDER BY RAND() LIMIT 1', (err, results) => {
        if (err || results.length === 0) {
            bot.sendMessage(chatId, 'Ошибка или нет предметов');
            return;
        }
        const item = results[0];
        bot.sendMessage(chatId, `(${item.id}) - ${item.name}: ${item.desc}`);
    });
});

bot.onText(/\/deleteItem (.+)/, (msg, match) => {
    updateUserLastMessage(msg.from.id);
    const chatId = msg.chat.id;
    const id = parseInt(match[1], 10);
    if (isNaN(id)) { bot.sendMessage(chatId, 'ID должен быть числом'); return; }
    connection.query('SELECT * FROM Items WHERE id = ?', [id], (err, results) => {
        if (err || results.length === 0) { bot.sendMessage(chatId, 'Предмет не найден'); return; }
        connection.query('DELETE FROM Items WHERE id = ?', [id], (err2, result) => {
            if (err2) { bot.sendMessage(chatId, 'Ошибка при удалении'); return; }
            bot.sendMessage(chatId, 'Удачно');
        });
    });
});

bot.onText(/\/getItemByID (.+)/, (msg, match) => {
    updateUserLastMessage(msg.from.id);
    const chatId = msg.chat.id;
    const id = parseInt(match[1], 10);
    if (isNaN(id)) { bot.sendMessage(chatId, 'ID должен быть числом'); return; }
    connection.query('SELECT * FROM Items WHERE id = ?', [id], (err, results) => {
        if (err || results.length === 0) { bot.sendMessage(chatId, 'Предмет не найден'); return; }
        const item = results[0];
        bot.sendMessage(chatId, `(${item.id}) - ${item.name}: ${item.desc}`);
    });
});

bot.onText(/!qr (.+)/, async (msg, match) => {
    updateUserLastMessage(msg.from.id);
    const chatId = msg.chat.id;
    const text = match[1];
    try {
        const qrBuffer = await QRCode.toBuffer(text);
        await bot.sendPhoto(chatId, qrBuffer, { caption: `✅ QR-код для: "${text}"` });
    } catch (error) {
        bot.sendMessage(chatId, '❌ Не удалось создать QR-код.');
    }
});

bot.onText(/!webscr (.+)/, async (msg, match) => {
    updateUserLastMessage(msg.from.id);
    const chatId = msg.chat.id;
    let url = match[1];
    if (!url.startsWith('http://') && !url.startsWith('https://')) url = 'http://' + url;
    try {
        new URL(url);
    } catch (_) {
        bot.sendMessage(chatId, '❌ Некорректный URL');
        return;
    }
    await bot.sendMessage(chatId, '⏳ Делаю скриншот...');
    let browser = null;
    try {
        browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
        const page = await browser.newPage();
        await page.setViewport({ width: 1280, height: 720 });
        await page.goto(url, { waitUntil: 'networkidle2' });
        const screenshotBuffer = await page.screenshot({ fullPage: false });
        await browser.close();
        await bot.sendPhoto(chatId, screenshotBuffer, { caption: `✅ Скриншот для: ${url}` });
    } catch (error) {
        if (browser) await browser.close();
        bot.sendMessage(chatId, '❌ Не удалось сделать скриншот.');
    }
});

bot.onText(/\/vk (.+)/, async (msg, match) => {
    updateUserLastMessage(msg.from.id);
    const chatId = msg.chat.id;
    const identifier = match[1].trim();
    await bot.sendMessage(chatId, '🔍 Проверяю...');
    const result = await checkVKProfile(identifier);
    if (result.error) {
        await bot.sendMessage(chatId, `❌ ${result.error}`);
        return;
    }
    let message = `📊 **РЕЗУЛЬТАТ ПРОВЕРКИ**\n\n${result.verdict}\n📈 Рейтинг: ${result.score}%\n\n📋 ${result.userInfo}\n\n📌 Причины:\n${result.reasons.map(r => `• ${r}`).join('\n')}`;
    await bot.sendMessage(chatId, message, { parse_mode: 'Markdown' });
});

bot.onText(/\/admin_panel/, async (msg) => {
    const userId = msg.from.id, chatId = msg.chat.id;
    const [isAdmin] = await query('SELECT * FROM group_members WHERE user_id = ? AND role = "admin" LIMIT 1', [userId]);
    if (isAdmin.length === 0) {
        await bot.sendMessage(chatId, '⛔ У вас нет прав администратора.');
        return;
    }
    const keyboard = {
        inline_keyboard: [
            [{ text: '📋 Заявки на группы', callback_data: 'admin_requests' }],
            [{ text: '👥 Управление ролями', callback_data: 'admin_roles' }]
        ]
    };
    await bot.sendMessage(chatId, '👑 Панель администратора:', { reply_markup: keyboard });
});

// =============================================
// 10. ОБРАБОТКА НАЖАТИЙ (callback_query)
// =============================================
bot.on('callback_query', async (query) => {
    const userId = query.from.id, chatId = query.message.chat.id, data = query.data;
    await bot.answerCallbackQuery(query.id);

    // Пагинация групп
    if (data.startsWith('groups_page_')) {
        const page = parseInt(data.split('_')[2]);
        await bot.deleteMessage(chatId, query.message.message_id);
        await showGroupList(chatId, page);
        return;
    }

    // Выбор группы
    if (data.startsWith('select_group_')) {
        const groupId = parseInt(data.split('_')[2]);
        await query('INSERT INTO group_members (user_id, group_id, role) VALUES (?, ?, ?)', [userId, groupId, 'member']);
        clearState(userId);
        await bot.deleteMessage(chatId, query.message.message_id);
        await showGroupMenu(chatId, groupId);
        return;
    }

    // Добавление группы
    if (data === 'add_group') {
        setState(userId, 'waiting_for_group_name');
        await bot.deleteMessage(chatId, query.message.message_id);
        await bot.sendMessage(chatId, '✏️ Введите название новой группы:');
        return;
    }

    // Отмена
    if (data === 'cancel_action') {
        clearState(userId);
        await bot.deleteMessage(chatId, query.message.message_id);
        await bot.sendMessage(chatId, '❌ Действие отменено.');
        const member = await getGroupMember(userId);
        if (member) await showGroupMenu(chatId, member.group_id);
        else await showGroupList(chatId, 0);
        return;
    }

    // Задачи
    if (data.startsWith('tasks_')) {
        const groupId = parseInt(data.split('_')[1]);
        await showTasks(chatId, groupId, 0);
        return;
    }

    // Пагинация задач
    if (data.startsWith('tasks_page_')) {
        const parts = data.split('_');
        const groupId = parseInt(parts[2]), page = parseInt(parts[3]);
        await bot.deleteMessage(chatId, query.message.message_id);
        await showTasks(chatId, groupId, page);
        return;
    }

    // Назад в меню
    if (data.startsWith('back_to_menu_')) {
        const groupId = parseInt(data.split('_')[3]);
        await bot.deleteMessage(chatId, query.message.message_id);
        await showGroupMenu(chatId, groupId);
        return;
    }

    // Сменить группу
    if (data === 'change_group') {
        await bot.deleteMessage(chatId, query.message.message_id);
        await showGroupList(chatId, 0);
        return;
    }

    // Добавление задачи (выбор предмета)
    if (data.startsWith('add_task_')) {
        const groupId = parseInt(data.split('_')[2]);
        setState(userId, 'adding_task', { groupId, step: 'choose_subject' });
        await showSubjectsForTask(chatId, groupId);
        return;
    }

    // Выбор предмета для задачи
    if (data.startsWith('task_subject_')) {
        const subjectId = parseInt(data.split('_')[2]);
        const state = getState(userId);
        state.data.subjectId = subjectId;
        state.data.step = 'enter_title';
        setState(userId, 'adding_task', state.data);
        await bot.deleteMessage(chatId, query.message.message_id);
        await bot.sendMessage(chatId, '✏️ Введите название задачи:');
        return;
    }

    // Новый предмет
    if (data === 'task_new_subject') {
        const state = getState(userId);
        state.data.step = 'enter_new_subject';
        setState(userId, 'adding_task', state.data);
        await bot.deleteMessage(chatId, query.message.message_id);
        await bot.sendMessage(chatId, '✏️ Введите название нового предмета:');
        return;
    }

    // Задача для себя
    if (data === 'task_self') {
        const state = getState(userId);
        const taskData = state.data;
        await saveTask(userId, taskData.groupId, taskData.subjectId, taskData.title, taskData.description, taskData.deadline, false);
        await bot.deleteMessage(chatId, query.message.message_id);
        await bot.sendMessage(chatId, '✅ Задача добавлена!');
        clearState(userId);
        await showGroupMenu(chatId, taskData.groupId);
        return;
    }

    // Задача для всех
    if (data === 'task_all') {
        const state = getState(userId);
        const taskData = state.data;
        const isCur = await isCurator(userId, taskData.groupId);
        if (isCur) {
            await saveTask(userId, taskData.groupId, taskData.subjectId, taskData.title, taskData.description, taskData.deadline, true);
            await bot.deleteMessage(chatId, query.message.message_id);
            await bot.sendMessage(chatId, '✅ Общая задача добавлена!');
            clearState(userId);
            await showGroupMenu(chatId, taskData.groupId);
        } else {
            await saveTask(userId, taskData.groupId, taskData.subjectId, taskData.title, taskData.description, taskData.deadline, true);
            const [curators] = await query('SELECT user_id FROM group_members WHERE group_id = ? AND role IN ("curator", "admin")', [taskData.groupId]);
            curators.forEach(c => bot.sendMessage(c.user_id, `📢 Пользователь ${userId} добавил общую задачу: "${taskData.title}"`));
            await bot.deleteMessage(chatId, query.message.message_id);
            await bot.sendMessage(chatId, '✅ Задача создана! Кураторы уведомлены.');
            clearState(userId);
            await showGroupMenu(chatId, taskData.groupId);
        }
        return;
    }

    // Отметка выполненной
    if (data.startsWith('complete_task_')) {
        const groupId = parseInt(data.split('_')[2]);
        const [tasks] = await query(
            `SELECT id, title FROM tasks WHERE group_id = ? AND status = 'pending' AND (is_for_all = 1 OR creator_id = ?)`,
            [groupId, userId]
        );
        if (tasks.length === 0) {
            await bot.sendMessage(chatId, '📭 Нет активных задач.');
            return;
        }
        const keyboard = { inline_keyboard: [] };
        tasks.forEach(t => keyboard.inline_keyboard.push([{ text: `✅ ${t.title}`, callback_data: `complete_do_${t.id}` }]));
        keyboard.inline_keyboard.push([{ text: '🔙 Назад', callback_data: `back_to_menu_${groupId}` }]);
        await bot.sendMessage(chatId, '📋 Выберите задачу:', { reply_markup: keyboard });
        return;
    }

    if (data.startsWith('complete_do_')) {
        const taskId = parseInt(data.split('_')[2]);
        await query('UPDATE tasks SET status = "completed" WHERE id = ?', [taskId]);
        await bot.editMessageText('✅ Задача отмечена как выполненная!', { chat_id: chatId, message_id: query.message.message_id });
        const member = await getGroupMember(userId);
        if (member) await showGroupMenu(chatId, member.group_id);
        return;
    }

    // Уведомление группе
    if (data.startsWith('notify_group_')) {
        const groupId = parseInt(data.split('_')[2]);
        setState(userId, 'waiting_for_notification', { groupId });
        await bot.deleteMessage(chatId, query.message.message_id);
        await bot.sendMessage(chatId, '✏️ Введите текст уведомления:');
        return;
    }

    // Расписание (просмотр)
    if (data.startsWith('schedule_')) {
        const groupId = parseInt(data.split('_')[1]);
        await showSchedule(chatId, groupId);
        return;
    }

    // Редактирование расписания
    if (data.startsWith('edit_schedule_')) {
        const groupId = parseInt(data.split('_')[2]);
        await editScheduleMenu(chatId, groupId);
        return;
    }

    // Добавление занятия в расписание (выбор предмета)
    if (data.startsWith('schedule_subject_')) {
        const subjectId = parseInt(data.split('_')[2]);
        const state = getState(userId);
        state.data.subjectId = subjectId;
        state.data.step = 'schedule_day';
        setState(userId, 'adding_schedule', state.data);
        await bot.deleteMessage(chatId, query.message.message_id);
        const days = ['ПН', 'ВТ', 'СР', 'ЧТ', 'ПТ', 'СБ', 'ВС'];
        const keyboard = { inline_keyboard: days.map((d,i) => [{ text: d, callback_data: `schedule_day_${i+1}` }]) };
        keyboard.inline_keyboard.push([{ text: '❌ Отмена', callback_data: 'cancel_action' }]);
        await bot.sendMessage(chatId, '📅 Выберите день недели:', { reply_markup: keyboard });
        return;
    }

    if (data.startsWith('schedule_day_')) {
        const day = parseInt(data.split('_')[2]);
        const state = getState(userId);
        state.data.day = day;
        state.data.step = 'schedule_start';
        setState(userId, 'adding_schedule', state.data);
        await bot.deleteMessage(chatId, query.message.message_id);
        await bot.sendMessage(chatId, '🕒 Введите время начала (ЧЧ:ММ):');
        return;
    }

    // Настройки
    if (data.startsWith('settings_')) {
        const groupId = parseInt(data.split('_')[1]) || 0;
        await showSettings(chatId, userId, groupId);
        return;
    }

    if (data === 'toggle_notif') {
        const settings = await getUserSettings(userId);
        await updateUserSetting(userId, 'notifications_enabled', !settings.notifications_enabled);
        await bot.answerCallbackQuery(query.id, { text: '🔔 Обновлено!' });
        const groupId = 0; // можно достать из состояния, но для простоты передадим 0
        await showSettings(chatId, userId, groupId);
        return;
    }

    if (data === 'toggle_input') {
        const settings = await getUserSettings(userId);
        const newVal = settings.preferred_input === 'buttons' ? 'text' : 'buttons';
        await updateUserSetting(userId, 'preferred_input', newVal);
        await bot.answerCallbackQuery(query.id, { text: '📥 Изменено!' });
        await showSettings(chatId, userId, 0);
        return;
    }

    // ---------- АДМИН-ПАНЕЛЬ ----------
    if (data === 'admin_requests') {
        const [requests] = await query('SELECT id, user_id, group_name, created_at FROM join_requests WHERE status = "pending"');
        if (requests.length === 0) {
            await bot.editMessageText('📭 Нет заявок.', { chat_id: chatId, message_id: query.message.message_id });
            return;
        }
        let reply = '📋 Заявки:\n\n';
        const keyboard = { inline_keyboard: [] };
        requests.forEach(r => {
            reply += `#${r.id} | ${r.group_name} | от ${r.user_id}\n`;
            keyboard.inline_keyboard.push([
                { text: `✅ Одобрить #${r.id}`, callback_data: `approve_group_${r.id}` },
                { text: `❌ Отклонить #${r.id}`, callback_data: `reject_group_${r.id}` }
            ]);
        });
        await bot.editMessageText(reply, { chat_id: chatId, message_id: query.message.message_id, reply_markup: keyboard });
        return;
    }

    if (data.startsWith('approve_group_')) {
        const requestId = parseInt(data.split('_')[2]);
        const [req] = await query('SELECT * FROM join_requests WHERE id = ?', [requestId]);
        if (!req.length) { await bot.sendMessage(chatId, '❌ Заявка не найдена.'); return; }
        const [result] = await query('INSERT INTO groups (name) VALUES (?)', [req[0].group_name]);
        const groupId = result.insertId;
        await query('INSERT INTO group_members (user_id, group_id, role) VALUES (?, ?, ?)', [req[0].user_id, groupId, 'admin']);
        await query('UPDATE join_requests SET status = "approved" WHERE id = ?', [requestId]);
        await bot.editMessageText(`✅ Заявка #${requestId} одобрена. Группа "${req[0].group_name}" создана.`, { chat_id: chatId, message_id: query.message.message_id });
        await bot.sendMessage(req[0].user_id, `🎉 Группа "${req[0].group_name}" создана!`);
        return;
    }

    if (data.startsWith('reject_group_')) {
        const requestId = parseInt(data.split('_')[2]);
        await query('UPDATE join_requests SET status = "rejected" WHERE id = ?', [requestId]);
        await bot.editMessageText(`❌ Заявка #${requestId} отклонена.`, { chat_id: chatId, message_id: query.message.message_id });
        return;
    }

    if (data === 'admin_roles') {
        const [groups] = await query('SELECT id, name FROM groups');
        if (!groups.length) {
            await bot.editMessageText('📭 Групп нет.', { chat_id: chatId, message_id: query.message.message_id });
            return;
        }
        const keyboard = { inline_keyboard: [] };
        groups.forEach(g => keyboard.inline_keyboard.push([{ text: g.name, callback_data: `admin_group_${g.id}` }]));
        keyboard.inline_keyboard.push([{ text: '🔙 Назад', callback_data: 'admin_back' }]);
        await bot.editMessageText('👑 Выберите группу:', { chat_id: chatId, message_id: query.message.message_id, reply_markup: keyboard });
        return;
    }

    if (data.startsWith('admin_group_')) {
        const groupId = parseInt(data.split('_')[2]);
        const [members] = await query(
            'SELECT gm.user_id, gm.role, u.username, u.first_name FROM group_members gm JOIN users u ON gm.user_id = u.user_id WHERE gm.group_id = ?',
            [groupId]
        );
        let reply = '👥 Участники:\n\n';
        const keyboard = { inline_keyboard: [] };
        members.forEach(m => {
            const name = m.username ? `@${m.username}` : `${m.first_name} (${m.user_id})`;
            reply += `- ${name} — ${m.role}\n`;
            keyboard.inline_keyboard.push([
                { text: `🔄 Сменить роль ${name}`, callback_data: `change_role_${m.user_id}_${groupId}` }
            ]);
        });
        keyboard.inline_keyboard.push([{ text: '🔙 Назад', callback_data: 'admin_back' }]);
        await bot.editMessageText(reply, { chat_id: chatId, message_id: query.message.message_id, reply_markup: keyboard });
        return;
    }

    if (data.startsWith('change_role_')) {
        const parts = data.split('_');
        const targetUserId = parseInt(parts[2]), groupId = parseInt(parts[3]);
        const keyboard = {
            inline_keyboard: [
                [{ text: '👤 Участник', callback_data: `set_role_${targetUserId}_${groupId}_member` }],
                [{ text: '📚 Куратор', callback_data: `set_role_${targetUserId}_${groupId}_curator` }],
                [{ text: '👑 Админ', callback_data: `set_role_${targetUserId}_${groupId}_admin` }]
            ]
        };
        await bot.sendMessage(chatId, '🎯 Выберите роль:', { reply_markup: keyboard });
        return;
    }

    if (data.startsWith('set_role_')) {
        const parts = data.split('_');
        const targetUserId = parseInt(parts[2]), groupId = parseInt(parts[3]), role = parts[4];
        await query('UPDATE group_members SET role = ? WHERE user_id = ? AND group_id = ?', [role, targetUserId, groupId]);
        await bot.editMessageText(`✅ Роль пользователя ${targetUserId} обновлена на "${role}".`, { chat_id: chatId, message_id: query.message.message_id });
        await bot.sendMessage(targetUserId, `🔔 Ваша роль в группе изменена на "${role}".`);
        return;
    }

    if (data === 'admin_back') {
        const keyboard = {
            inline_keyboard: [
                [{ text: '📋 Заявки на группы', callback_data: 'admin_requests' }],
                [{ text: '👥 Управление ролями', callback_data: 'admin_roles' }]
            ]
        };
        await bot.editMessageText('👑 Панель администратора:', { chat_id: chatId, message_id: query.message.message_id, reply_markup: keyboard });
        return;
    }

    // Заглушка для настроек
    if (data.startsWith('settings_')) {
        // уже обработано выше
        return;
    }
});

// =============================================
// 11. ОБРАБОТЧИК ТЕКСТОВЫХ СООБЩЕНИЙ
// =============================================
bot.on('message', async (msg) => {
    const userId = msg.from.id, chatId = msg.chat.id, text = msg.text;
    if (!text) return;
    updateUserLastMessage(userId);
    const state = getState(userId);

    // Ожидание названия группы
    if (state.step === 'waiting_for_group_name') {
        const [existing] = await query('SELECT id FROM groups WHERE name = ?', [text]);
        if (existing.length) {
            await bot.sendMessage(chatId, '❌ Группа уже существует.');
            return;
        }
        await query('INSERT INTO join_requests (user_id, group_name) VALUES (?, ?)', [userId, text]);
        clearState(userId);
        await bot.sendMessage(chatId, `✅ Заявка на группу "${text}" отправлена.`);
        await showGroupList(chatId, 0);
        return;
    }

    // Уведомление группе
    if (state.step === 'waiting_for_notification') {
        const groupId = state.data.groupId;
        const [members] = await query('SELECT user_id FROM group_members WHERE group_id = ?', [groupId]);
        let sent = 0;
        for (const m of members) {
            try { await bot.sendMessage(m.user_id, `📢 [Оповещение]\n\n${text}`); sent++; } catch(e) {}
        }
        clearState(userId);
        await bot.sendMessage(chatId, `✅ Уведомление отправлено ${sent} участникам.`);
        await showGroupMenu(chatId, groupId);
        return;
    }

    // Добавление задачи
    if (state.step === 'adding_task') {
        const data = state.data;
        if (data.step === 'enter_new_subject') {
            const [existing] = await query('SELECT id FROM subjects WHERE group_id = ? AND name = ?', [data.groupId, text]);
            if (existing.length) {
                await bot.sendMessage(chatId, '❌ Такой предмет уже есть.');
                return;
            }
            const [result] = await query('INSERT INTO subjects (group_id, name) VALUES (?, ?)', [data.groupId, text]);
            data.subjectId = result.insertId;
            data.step = 'enter_title';
            setState(userId, 'adding_task', data);
            await bot.sendMessage(chatId, '✅ Предмет добавлен! Теперь введите название задачи:');
            return;
        }
        if (data.step === 'enter_title') {
            data.title = text;
            data.step = 'enter_description';
            setState(userId, 'adding_task', data);
            await bot.sendMessage(chatId, '✏️ Введите описание (или "-"):');
            return;
        }
        if (data.step === 'enter_description') {
            data.description = text === '-' ? '' : text;
            data.step = 'enter_deadline';
            setState(userId, 'adding_task', data);
            await bot.sendMessage(chatId, '📅 Дедлайн (ГГГГ-ММ-ДД):');
            return;
        }
        if (data.step === 'enter_deadline') {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
                await bot.sendMessage(chatId, '❌ Неверный формат.');
                return;
            }
            data.deadline = text;
            const keyboard = {
                inline_keyboard: [
                    [{ text: '👤 Для себя', callback_data: 'task_self' }],
                    [{ text: '👥 Для всех', callback_data: 'task_all' }]
                ]
            };
            await bot.sendMessage(chatId, '🔔 Кому назначить?', { reply_markup: keyboard });
            return;
        }
    }

    // Добавление расписания
    if (state.step === 'adding_schedule') {
        const data = state.data;
        if (data.step === 'schedule_start') {
            if (!/^\d{2}:\d{2}$/.test(text)) {
                await bot.sendMessage(chatId, '❌ Формат ЧЧ:ММ');
                return;
            }
            data.start_time = text;
            data.step = 'schedule_end';
            setState(userId, 'adding_schedule', data);
            await bot.sendMessage(chatId, '🕒 Введите время окончания (ЧЧ:ММ):');
            return;
        }
        if (data.step === 'schedule_end') {
            if (!/^\d{2}:\d{2}$/.test(text)) {
                await bot.sendMessage(chatId, '❌ Формат ЧЧ:ММ');
                return;
            }
            data.end_time = text;
            data.step = 'schedule_teacher';
            setState(userId, 'adding_schedule', data);
            await bot.sendMessage(chatId, '👨‍🏫 Введите преподавателя (или "-"):');
            return;
        }
        if (data.step === 'schedule_teacher') {
            const teacher = text === '-' ? null : text;
            await query(
                'INSERT INTO schedule (group_id, subject_id, day_of_week, start_time, end_time, teacher) VALUES (?, ?, ?, ?, ?, ?)',
                [data.groupId, data.subjectId, data.day, data.start_time, data.end_time, teacher]
            );
            clearState(userId);
            await bot.sendMessage(chatId, '✅ Занятие добавлено!');
            await showGroupMenu(chatId, data.groupId);
            return;
        }
    }
});

// =============================================
// 12. ЕЖЕДНЕВНЫЕ ТАЙМЕРЫ (cron)
// =============================================
async function checkInactiveUsers() {
    console.log('🕐 Проверка неактивных...');
    const twoDaysAgo = new Date();
    twoDaysAgo.setDate(twoDaysAgo.getDate() - 2);
    const dateStr = twoDaysAgo.toISOString().split('T')[0];
    try {
        const [users] = await query('SELECT user_id FROM users WHERE last_message <= ? OR last_message IS NULL', [dateStr]);
        console.log(`Найдено неактивных: ${users.length}`);
        for (const user of users) {
            const [items] = await query('SELECT * FROM Items ORDER BY RAND() LIMIT 1');
            if (items.length) {
                const item = items[0];
                await bot.sendMessage(user.user_id, `(${item.id}) - ${item.name}: ${item.desc}`).catch(() => {});
            }
        }
    } catch (err) {
        console.error('Ошибка checkInactiveUsers:', err);
    }
}

async function checkDeadlines() {
    console.log('🕐 Проверка дедлайнов...');
    const today = new Date();
    try {
        const [tasks] = await query(
            `SELECT t.*, gm.user_id FROM tasks t
             JOIN group_members gm ON t.group_id = gm.group_id
             WHERE t.status = 'pending' AND (t.is_for_all = 1 OR gm.user_id = t.creator_id)`
        );
        for (const task of tasks) {
            const deadline = new Date(task.deadline);
            const diff = Math.ceil((deadline - today) / (1000*60*60*24));
            if (diff === 7) {
                await bot.sendMessage(task.user_id, `⚠️ До дедлайна "${task.title}" осталась неделя!`);
            } else if (diff <= 3 && diff > 0) {
                await bot.sendMessage(task.user_id, `🚨 До дедлайна "${task.title}" осталось ${diff} дня(ей)!`);
            }
        }
    } catch (err) {
        console.error('Ошибка checkDeadlines:', err);
    }
}

cron.schedule('0 13 * * *', checkInactiveUsers, { timezone: "Europe/Moscow" });
cron.schedule('0 13 * * *', checkDeadlines, { timezone: "Europe/Moscow" });
console.log('⏰ Таймеры уведомлений запущены (13:00 МСК)');

console.log('Telegram бот запущен и слушает сообщения...');
app.listen(3000, () => console.log('Сервер запущен на http://localhost:3000'));