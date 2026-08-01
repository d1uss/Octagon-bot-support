const bot = require('../index');
const { query } = require('../../config/db');
const { getState, setState, clearState } = require('../../utils/state');
const { getGroupMember, isCurator, saveTask, getUserSettings, updateUserSetting } = require('../../utils/helpers');
const { showGroupList, showGroupMenu } = require('../menu/group');
const { showTasks, showSubjectsForTask } = require('../menu/tasks');
const { showSchedule, editScheduleMenu } = require('../menu/schedule');
const { showSettings } = require('../menu/settings');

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
        await showSettings(chatId, userId, 0);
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