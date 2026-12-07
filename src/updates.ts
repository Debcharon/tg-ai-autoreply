// 默认情况下 Telegram 不推送 business 相关的 update，必须显式声明
export const ALLOWED_UPDATES = ["message", "business_connection", "business_message"] as const;
