const mysql = require('mysql2');

const connection = mysql.createConnection({
    host: 'localhost',
    user: 'root',
    password: '',
    database: 'ChatBotTests'
});

connection.connect(function(err) {
    if (err) {
        console.error('Ошибка подключения к БД: ' + err.stack);
        return;
    }
    console.log('Подключено к БД с ID ' + connection.threadId);
});

// Обёртка для промисов
const query = (sql, params) => connection.promise().query(sql, params);

module.exports = { connection, query };