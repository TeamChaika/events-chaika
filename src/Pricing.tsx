import { useEffect, useState } from "react";
import { Minus, Plus } from "lucide-react";
import {
  api,
  money,
  type EventData,
  type PriceQuote,
  type PriceTier,
  type TicketItem,
} from "./types";
import "./pricing.css";

const gastrodvorTicketOrder = ["basic", "premium", "child", "teen"];

export function usePriceQuote(
  eventId: string,
  quantity: number,
  promoCode = "",
  ticketOption = "",
  ticketItems?: TicketItem[],
) {
  const [revision, setRevision] = useState(0);
  const selection =
    ticketItems === undefined ? "" : JSON.stringify(ticketItems);
  const requestKey = JSON.stringify([
    eventId,
    quantity,
    promoCode,
    ticketOption,
    selection,
    revision,
  ]);
  const [state, setState] = useState<{
    key: string;
    quote?: PriceQuote;
    error?: string;
  }>();
  useEffect(() => {
    const controller = new AbortController();
    if (quantity < 1) {
      setState({ key: requestKey, error: "Выберите хотя бы один билет" });
      return;
    }
    api<PriceQuote>(
      `/events/${encodeURIComponent(eventId)}/quote?` +
        new URLSearchParams({
          quantity: String(quantity),
          ...(promoCode ? { promo_code: promoCode } : {}),
          ...(ticketOption ? { ticket_option: ticketOption } : {}),
          ...(selection ? { ticket_items: selection } : {}),
        }),
      { signal: controller.signal },
    )
      .then((quote) => setState({ key: requestKey, quote }))
      .catch((error) => {
        if (!controller.signal.aborted)
          setState({ key: requestKey, error: (error as Error).message });
      });
    return () => controller.abort();
  }, [eventId, quantity, promoCode, ticketOption, selection, requestKey]);
  return {
    quote: state?.key === requestKey ? state.quote : undefined,
    quoteError: state?.key === requestKey ? state.error : undefined,
    refreshQuote: () => setRevision((value) => value + 1),
  };
}

export function TicketOptions({
  event,
  value,
  onChange,
  disabled = false,
}: {
  event: EventData;
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  if (!event.ticket_options?.length) return null;
  return (
    <fieldset className="ticket-options" disabled={disabled}>
      <legend>Вариант билета</legend>
      {event.ticket_options.map((option) => (
        <label
          key={option.id}
          className={value === option.id ? "selected" : ""}
        >
          <input
            type="radio"
            name="ticket_option"
            value={option.id}
            checked={value === option.id}
            onChange={() => onChange(option.id)}
          />
          <span>{option.label}</span>
          <strong>{money(event.price + option.surcharge)}</strong>
        </label>
      ))}
      <small>Выбранный вариант — для всех гостей в этом заказе.</small>
    </fieldset>
  );
}

export function TicketQuantities({
  event,
  counts,
  onChange,
  disabled = false,
}: {
  event: EventData;
  counts: Record<string, number>;
  onChange: (id: string, delta: number) => void;
  disabled?: boolean;
}) {
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  const gastrodvor = event.layout === "gastrodvor-new-year";
  const rank = (id: string) => {
    const position = gastrodvorTicketOrder.indexOf(id);
    return position < 0 ? gastrodvorTicketOrder.length : position;
  };
  const options = [...(event.ticket_options || [])].sort((a, b) =>
    gastrodvor
      ? rank(a.id) - rank(b.id)
      : Number(b.id === "adult") - Number(a.id === "adult"),
  );
  return (
    <fieldset className="ticket-quantities" disabled={disabled}>
      <legend>Билеты для ваших гостей</legend>
      <p>
        {gastrodvor
          ? "Билеты разных категорий можно оплатить одним заказом."
          : "Взрослые и детские билеты можно оплатить одним заказом."}
      </p>
      {options.map((option) => (
        <div className="ticket-quantity-row" key={option.id}>
          <div>
            <strong id={`category-${option.id}`}>{option.label}</strong>
            <span>{money(event.price + option.surcharge)} за гостя</span>
          </div>
          <div className="stepper">
            <button
              type="button"
              aria-label={`Уменьшить: ${option.label}`}
              disabled={disabled || !counts[option.id]}
              onClick={() => onChange(option.id, -1)}
            >
              <Minus size={17} />
            </button>
            <output
              aria-labelledby={`category-${option.id}`}
              aria-live="polite"
            >
              {counts[option.id] || 0}
            </output>
            <button
              type="button"
              aria-label={`Увеличить: ${option.label}`}
              disabled={disabled || total >= Math.min(10, event.available)}
              onClick={() => onChange(option.id, 1)}
            >
              <Plus size={17} />
            </button>
          </div>
        </div>
      ))}
      <small>
        Всего гостей: {total}. До {Math.min(10, event.available)} билетов в
        одном заказе.
      </small>
    </fieldset>
  );
}

export function PriceBreakdown({ quote }: { quote?: PriceQuote }) {
  return (
    <div className="price-breakdown" aria-live="polite">
      {quote ? (
        quote.lines.map((line, index) => (
          <div key={index}>
            <span>
              {line.ticket_label && <>{line.ticket_label} · </>}
              {line.quantity} × {money(line.unit_price)}
            </span>
            <span>{money(line.total)}</span>
          </div>
        ))
      ) : (
        <p role="status">Уточняем стоимость…</p>
      )}
      {quote?.promo && (
        <div className="promo-summary">
          <span>Скидка по коду {quote.promo.code}</span>
          <strong>−{money(quote.discount_total)}</strong>
        </div>
      )}
      {quote?.promo && quote.promo.discounted_quantity < quote.quantity && (
        <p className="small-text muted">
          Скидка на {quote.promo.discounted_quantity} из {quote.quantity}{" "}
          билетов. Остальные — по полной цене.
        </p>
      )}
    </div>
  );
}

export function PriceSchedule({ tiers }: { tiers: PriceTier[] }) {
  return (
    <ol className="price-schedule" aria-label="Ценовые ступени билетов">
      {tiers.map((tier, index) => (
        <li key={index}>
          <span>
            {index === 0
              ? `Первые ${tier.up_to} билетов`
              : tier.up_to
                ? `Билеты ${tiers[index - 1].up_to! + 1}–${tier.up_to}`
                : `С ${tiers[index - 1].up_to! + 1}-го билета`}
          </span>
          <strong>{money(tier.price)}</strong>
        </li>
      ))}
    </ol>
  );
}
