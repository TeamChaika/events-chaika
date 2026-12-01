export type PriceTier = { up_to: number | null; price: number };
export type TicketItem = { ticket_option: string; quantity: number };
export type PriceLine = {
  ticket_option?: string;
  ticket_label?: string;
  tier?: number;
  quantity: number;
  unit_price: number;
  total: number;
};
export type PriceQuote = {
  ticket_option: string;
  ticket_label: string;
  quantity: number;
  lines: PriceLine[];
  total: number;
  subtotal: number;
  discount_total: number;
  promo: {
    code: string;
    kind: "fixed" | "percent";
    value: number;
    discounted_quantity: number;
  } | null;
};
export class ApiError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}
export type EventData = {
  ticket_options?: { id: string; label: string; surcharge: number }[];
  id: string;
  public_slug?: string | null;
  title: string;
  subtitle: string;
  date: string;
  time: string;
  venue: string;
  address: string;
  price: number;
  base_price?: number;
  price_tiers?: PriceTier[] | null;
  capacity: number;
  available: number;
  description: string;
  dresscode: string;
  age: number;
  published: boolean | number;
  sales_open: boolean | number;
  hero_image: string;
  payment_account?: "default" | "livadia";
  layout?: "default" | "odisseya" | "new-year" | "gastrodvor-new-year";
  contact_phone?: string;
};
export const eventPath = (event: Pick<EventData, "id" | "public_slug">) =>
  `/e/${encodeURIComponent(event.public_slug || event.id)}`;
export type Config = {
  demo: boolean;
  paymentMode: string;
  paymentReady: boolean;
};
export type TicketData = {
  ticket_label?: string;
  code: string;
  ordinal: number;
  used_at: string | null;
  qr_image: string;
  group?: { issued: number; checked: number; remaining: number };
};
export type OrderData = {
  ticket_option: string;
  ticket_label: string;
  id: string;
  access_token: string;
  event: EventData;
  first_name: string;
  last_name: string;
  quantity: number;
  unit_price: number;
  price_breakdown: PriceLine[];
  total: number;
  status: string;
  voided_at: string | null;
  is_test: boolean;
  method: string;
  mode: string;
  created_at: string;
  expires_at: string;
  payment_url: string | null;
  qr_image: string | null;
  tickets: TicketData[];
  delivery: { channel: string; status: string }[];
  unsubscribe_url: string | null;
};
export const money = (value: number) =>
  new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(
    value / 100,
  ) + " ₽";
export const dateLabel = (value: string) =>
  new Date(value + "T12:00:00").toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "long",
  });
export const statusLabel: Record<string, string> = {
  paid: "Оплачен",
  pending: "Ожидает оплаты",
  creating: "Создаём платёж",
  unknown: "Нужна проверка",
  failed: "Ошибка оплаты",
  expired: "Время истекло",
  cancelled: "Отменён",
  paid_review: "Оплачен · нужна проверка",
};
export const methodLabel: Record<string, string> = {
  sbp: "СБП",
  invite: "Пригласительный",
  cash: "Наличные",
};
export async function api<T>(url: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch("/api" + url, {
    ...init,
    headers: { "Content-Type": "application/json", ...init.headers },
  });
  const data = await r.json();
  if (!r.ok) throw new ApiError(data.error || "Ошибка соединения", data.code);
  return data;
}
