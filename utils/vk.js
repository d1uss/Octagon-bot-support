const axios = require('axios');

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

module.exports = { checkVKProfile };