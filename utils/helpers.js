const { query } = require('../config/db');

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

function updateUserLastMessage(userId) {
    const today = new Date().toISOString().split('T')[0];
    const { connection } = require('../config/db');
    connection.query(
        'UPDATE users SET last_message = ? WHERE user_id = ?',
        [today, userId],
        (err) => { if (err) console.error('Ошибка обновления last_message:', err); }
    );
}

module.exports = {
    saveUser,
    getGroupMember,
    getUserGroups,
    isCurator,
    isAdmin,
    saveTask,
    getUserSettings,
    updateUserSetting,
    updateUserLastMessage
};