const express = require('express');
const app = express();

// Подключаем конфигурацию БД
require('./config/db');

// Подключаем бота
require('./bot/index');

// Подключаем обработчики команд и нажатий
require('./bot/handlers/commands');
require('./bot/handlers/callbacks');
require('./bot/handlers/message');

// Подключаем маршруты Express
const routes = require('./routes/express');
routes(app);

// Подключаем таймеры
const cron = require('node-cron');
const { query } = require('./config/db');
const bot = require('./bot/index');

// Проверка неактивных пользователей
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

// Проверка дедлайнов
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