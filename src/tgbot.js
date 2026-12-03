// Long polling Telegram-бота. Рассчитан на один app-инстанс: при горизонтальном
// масштабировании getUpdates нужно вынести в отдельный процесс или заменить webhook'ом.
import { confirmLoginToken } from './tglogin.js';
import { log } from './openrouter.js';

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const API_BASE = `https://api.telegram.org/bot${BOT_TOKEN}`;

let running = false;
let controller = null;
let loopPromise = null;

function defaultSleep(ms, signal) {
  return new Promise(resolve => {
    const timer = setTimeout(done, ms);
    timer.unref();
    signal.addEventListener('abort', done, { once: true });
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
  });
}

export function startTelegramPolling({
  fetchImpl = fetch,
  confirm = confirmLoginToken,
  sleep = defaultSleep,
  logger = log,
} = {}) {
  if (running) return loopPromise;
  running = true;
  controller = new AbortController();
  const currentController = controller;

  loopPromise = (async () => {
    const api = async (method, payload = {}) => {
      const response = await fetchImpl(`${API_BASE}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: currentController.signal,
      });
      if (!response.ok) throw new Error(`Telegram ${method}: HTTP ${response.status}`);
      const data = await response.json();
      if (!data.ok) throw new Error(`Telegram ${method}: ${data.description || 'ошибка API'}`);
      return data.result;
    };

    let offset = 0;
    let webhookDeleted = false;
    while (running) {
      try {
        if (!webhookDeleted) {
          await api('deleteWebhook', { drop_pending_updates: false });
          webhookDeleted = true;
        }
        const updates = await api('getUpdates', { offset, timeout: 30 });
        for (const update of updates || []) {
          if (!running) break;
          const message = update.message;
          const text = String(message?.text || '').trim();
          const start = text.match(/^\/start(?:@[A-Za-z0-9_]+)?(?:\s+(.*))?$/);
          const senderId = message?.from?.id;
          const validSender = message?.chat?.type === 'private'
            && Number.isSafeInteger(senderId) && senderId > 0
            && senderId === message.chat.id
            && message.from.is_bot !== true;
          if (validSender && start) {
            const param = String(start[1] || '').trim();
            const auth = param.match(/^auth_([A-Za-z0-9_-]{32})$/);
            let answer;
            if (auth) {
              const confirmed = await confirm(auth[1], {
                telegramUserId: senderId,
                username: message.from.username || null,
              });
              answer = confirmed
                ? 'Вход подтверждён — вернитесь на сайт remontvision.ru'
                : 'Ссылка входа истекла — запросите новую на сайте remontvision.ru';
            } else {
              answer = 'Здравствуйте! AI-редизайн интерьера и вход в сервис: https://remontvision.ru';
            }
            try {
              await api('sendMessage', { chat_id: message.chat.id, text: answer });
            } catch (error) {
              if (!running) throw error;
              // Подтверждение уже в БД: update коммитим, повтор не должен писать «истекла».
              logger({
                event: 'telegram_send_error',
                update_id: update.update_id,
                error: String(error?.message || error).slice(0, 300),
              });
            }
          }
          // Следующий getUpdates подтверждает обработанный update: повторно его не получим.
          offset = Math.max(offset, Number(update.update_id) + 1);
        }
      } catch (error) {
        if (!running) break;
        logger({
          event: 'telegram_polling_error',
          error: String(error?.message || error).slice(0, 300),
        });
        await sleep(5000, currentController.signal);
      }
    }
  })().finally(() => {
    if (controller === currentController) {
      running = false;
      controller = null;
      loopPromise = null;
    }
  });
  return loopPromise;
}

export function stopTelegramPolling() {
  running = false;
  controller?.abort();
}
