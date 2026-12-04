// Тексты ошибок OAuth-возврата (?auth_error=<provider>) — по провайдеру.
// Без параметра — пустая строка (ошибки нет), неизвестный провайдер — общий текст.
const authErrorMessages: Record<string, string> = {
  yandex: 'Не удалось войти через Яндекс, попробуйте ещё раз',
  telegram: 'Не удалось войти через Telegram, попробуйте ещё раз',
  vk: 'Не удалось войти через VK. Попробуйте ещё раз.',
}

export function authErrorMessage(provider: string | null): string {
  if (!provider) return ''
  return authErrorMessages[provider] || 'Не удалось войти, попробуйте ещё раз'
}
