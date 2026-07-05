const express = require('express');
const app = express();

app.get('/', function(request, response) {
    response.send('<h1>Привет, Октагон!</h1>');
});

app.listen(3000, function() {
    console.log('Сервер запущен на http://localhost:3000');
});