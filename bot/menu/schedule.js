const bot = require('../index');
const { query } = require('../../config/db');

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

module.exports = { showSchedule, editScheduleMenu };