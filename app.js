const express = require('express');
const app = express();

// Обработчик для адреса /static
app.get('/static', function(request, response) {
    // Возвращаем JSON-ответ
    response.json({
        header: "Hello",
        body: "Octagon NodeJS Test"
    });
});
// Обработчик для адреса /dynamic
app.get('/dynamic', function(request, response) {
    // 1. Получаем параметры a, b, c из строки запроса
    // request.query — это объект, содержащий все параметры из URL после знака "?"[reference:1]
    const a = request.query.a;
    const b = request.query.b;
    const c = request.query.c;

    // 2. Проверяем, что все параметры переданы и являются числами
    // Функция isNaN() проверяет, является ли значение "не числом"
    if (a === undefined || b === undefined || c === undefined ||
        isNaN(a) || isNaN(b) || isNaN(c)) {
        // Если какое-то условие нарушено — возвращаем ошибку
        return response.json({
            header: "Error"
        });
    }

    // 3. Преобразуем параметры из строк в числа (они всегда приходят как текст)
    const numA = Number(a);
    const numB = Number(b);
    const numC = Number(c);

    // 4. Вычисляем результат по формуле: (a * b * c) / 3
    const result = (numA * numB * numC) / 3;

    // 5. Возвращаем успешный JSON-ответ
    response.json({
        header: "Calculated",
        body: String(result) // Превращаем число обратно в строку, как в примере
    });
});
app.listen(3000, function() {
    console.log('Сервер запущен на http://localhost:3000');
});