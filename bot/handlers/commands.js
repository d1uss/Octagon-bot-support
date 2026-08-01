const bot = require('../index');
const { query } = require('../../config/db');
const { QRCode } = require('qrcode');
const puppeteer = require('puppeteer');
const { getState, setState, clearState } = require('../../utils/state');
const {
    saveUser,
    getGroupMember,
    updateUserLastMessage,
    isAdmin
} = require('../../utils/helpers');
const { checkVKProfile } = require('../../utils/vk');
const { showGroupList, showGroupMenu } = require('../menu/group');
const { showTasks, showSubjectsForTask } = require('../menu/tasks');
const { showSchedule, editScheduleMenu } = require('../menu/schedule');
const { showSettings } = require('../menu/settings');

// /start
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

// /help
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

// /site
bot.onText(/\/site/, (msg) => {
    updateUserLastMessage(msg.from.id);
    bot.sendMessage(msg.chat.id, 'https://octagon.ru');
});

// /creator
bot.onText(/\/creator/, (msg) => {
    updateUserLastMessage(msg.from.id);
    bot.sendMessage(msg.chat.id, 'Создатель: Gusev Denis');
});

// /randomItem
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

// /deleteItem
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

// /getItemByID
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

// !qr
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

// !webscr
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

// /vk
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

// /admin_panel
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