const TelegramBot = require('node-telegram-bot-api');
const { SocksProxyAgent } = require('socks-proxy-agent');

const token = '8908468520:AAGOD7c-wXdYjN0p4xj__yRZg02_0VegJMc';
const proxyAgent = new SocksProxyAgent('socks5://127.0.0.1:1080');

const bot = new TelegramBot(token, {
    polling: true,
    request: { agent: proxyAgent }
});

module.exports = bot;