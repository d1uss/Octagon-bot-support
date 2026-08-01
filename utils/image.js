const puppeteer = require('puppeteer');

async function generateTasksImage(tasks, title = '📋 Список задач') {
    if (!tasks || tasks.length === 0) return null;
    const html = `
    <html>
    <head><meta charset="utf-8"><style>
        body { font-family: Arial, sans-serif; background: #f5f5f5; padding: 20px; }
        .container { max-width: 800px; margin: 0 auto; background: white; padding: 20px; border-radius: 10px; box-shadow: 0 2px 10px rgba(0,0,0,0.1); }
        h1 { color: #2c3e50; text-align: center; }
        .task { border-bottom: 1px solid #eee; padding: 12px 0; }
        .task:last-child { border-bottom: none; }
        .task-title { font-size: 18px; font-weight: bold; color: #2980b9; }
        .task-meta { color: #7f8c8d; font-size: 14px; margin-top: 5px; }
        .task-deadline { color: #e74c3c; font-weight: bold; }
        .task-subject { background: #ecf0f1; padding: 2px 8px; border-radius: 12px; display: inline-block; }
    </style></head>
    <body>
    <div class="container">
        <h1>${title}</h1>
        ${tasks.map(t => `
            <div class="task">
                <div class="task-title">${t.title}</div>
                <div class="task-meta">
                    <span class="task-subject">${t.subject_name}</span>
                    <span class="task-deadline">Дедлайн: ${new Date(t.deadline).toLocaleDateString('ru-RU')}</span>
                    ${t.is_for_all ? '👥 Общая' : '👤 Личная'}
                </div>
            </div>
        `).join('')}
    </div>
    </body>
    </html>`;
    const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage();
    await page.setContent(html);
    await page.setViewport({ width: 600, height: 100 + tasks.length * 80 });
    const screenshot = await page.screenshot({ fullPage: true });
    await browser.close();
    return screenshot;
}

module.exports = { generateTasksImage };