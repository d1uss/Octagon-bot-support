const bot = require('../index');
const { getUserSettings } = require('../../utils/helpers');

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

module.exports = { showSettings };