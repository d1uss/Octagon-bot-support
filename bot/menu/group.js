const bot = require('../index');
const { query } = require('../../config/db');
const { getState, setState, clearState } = require('../../utils/state');
const { getGroupMember, isCurator } = require('../../utils/helpers');

const ITEMS_PER_PAGE = 5;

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

module.exports = { showGroupList, showGroupMenu };