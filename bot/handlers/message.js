const bot = require('../index');
const { query } = require('../../config/db');
const { getState, setState, clearState } = require('../../utils/state');
const { updateUserLastMessage, getGroupMember, saveTask } = require('../../utils/helpers');
const { showGroupList, showGroupMenu } = require('../menu/group');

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