const bot = require('../index');
const { query } = require('../../config/db');
const { getState, setState, clearState } = require('../../utils/state');
const { getUserSettings, saveTask, isCurator, updateUserLastMessage } = require('../../utils/helpers');
const { generateTasksImage } = require('../../utils/image');

const ITEMS_PER_PAGE = 5;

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

module.exports = { showTasks, showSubjectsForTask };