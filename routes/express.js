const { connection } = require('../config/db');

module.exports = function(app) {
    app.get('/static', (req, res) => res.json({ header: "Hello", body: "Octagon NodeJS Test" }));
    app.get('/dynamic', (req, res) => {
        const { a, b, c } = req.query;
        if (a === undefined || b === undefined || c === undefined || isNaN(a) || isNaN(b) || isNaN(c))
            return res.json({ header: "Error" });
        res.json({ header: "Calculated", body: String((Number(a)*Number(b)*Number(c))/3) });
    });

    app.get('/getAllItems', (req, res) => {
        connection.query('SELECT * FROM Items', (err, results) => {
            if (err) return res.json(null);
            res.json(results);
        });
    });

    app.post('/addItem', (req, res) => {
        const { name, desc } = req.query;
        if (!name || !desc) return res.json(null);
        connection.query('INSERT INTO Items (name, `desc`) VALUES (?, ?)', [name, desc], (err, result) => {
            if (err) return res.json(null);
            res.json({ id: result.insertId, name, desc });
        });
    });

    app.post('/deleteItem', (req, res) => {
        const id = req.query.id;
        if (!id || isNaN(id)) return res.json(null);
        connection.query('SELECT * FROM Items WHERE id = ?', [id], (err, results) => {
            if (err || results.length === 0) return res.json({});
            connection.query('DELETE FROM Items WHERE id = ?', [id], (err2, result) => {
                if (err2) return res.json(null);
                res.json({});
            });
        });
    });

    app.post('/updateItem', (req, res) => {
        const { id, name, desc } = req.query;
        if (!id || isNaN(id) || !name || !desc) return res.json(null);
        connection.query('SELECT * FROM Items WHERE id = ?', [id], (err, results) => {
            if (err || results.length === 0) return res.json({});
            connection.query('UPDATE Items SET name = ?, `desc` = ? WHERE id = ?', [name, desc, id], (err2, result) => {
                if (err2) return res.json(null);
                res.json({ id: Number(id), name, desc });
            });
        });
    });
};