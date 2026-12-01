import React, { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  ArrowRight,
  CalendarDays,
  MapPin,
  Clock3,
  Ticket,
  X,
  Minus,
  Plus,
  Check,
  ShieldCheck,
  Smartphone,
  Mail,
  ChevronLeft,
  Download,
  LoaderCircle,
} from "lucide-react";
import {
  usePriceQuote,
  PriceBreakdown,
  TicketOptions,
  TicketQuantities,
} from "./Pricing";
import { Admin } from "./Admin";
import { Team } from "./Team";
import {
  orderAttribution,
  rememberSource,
  watchAttributionChoice,
} from "./attribution";
import {
  api,
  ApiError,
  money,
  dateLabel,
  statusLabel,
  type EventData,
  type Config,
  eventPath,
  type OrderData,
  type TicketData,
} from "./types";
import {
  Brand,
  EventPartners,
  ContactPhone,
  ErrorNotice,
  Spinner,
  Modal,
  GuestFields,
} from "./ui";
import { MoonScene } from "./MoonScene";
import { MoonLoader } from "./MoonLoader";
import { CinematicIntro } from "./CinematicIntro";
import {
  useIntroPlayback,
  MOON_INTRO_IMAGES,
  MOON_INTRO_DURATION,
} from "./useIntroPlayback";
import { TicketCard } from "./TicketCard";
import { OdisseyaLanding } from "./OdisseyaLanding";
import { EventCatalog } from "./EventCatalog";
import {
  publicEventRoute,
  ticketStatus,
  utmSearch,
  type EventLink,
} from "./public-events";
import { MarketingLink, UnsubscribePage } from "./Marketing";
import {
  CookieNotice,
  LegalLinks,
  LegalPage,
  legalHref,
  type LegalCatalog,
} from "./Legal";

// Keep the event details in a separate chunk from the hero and checkout.
const LandingPreviewSections = React.lazy(
  () => import("./LandingPreviewSections"),
);

const NewYearLanding = React.lazy(() => import("./NewYearLanding"));
const GastrodvorNewYearLanding = React.lazy(
  () => import("./GastrodvorNewYearLanding"),
);

function isNewYearLayout(layout: EventData["layout"]) {
  return layout === "new-year" || layout === "gastrodvor-new-year";
}

function Countdown({ event }: { event: EventData }) {
  const [time, setTime] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setTime(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const diff = Math.max(
      0,
      new Date(`${event.date}T${event.time}:00+03:00`).getTime() - time,
    ),
    days = Math.floor(diff / 86400000),
    hours = Math.floor(diff / 3600000) % 24,
    mins = Math.floor(diff / 60000) % 60,
    secs = Math.floor(diff / 1000) % 60;
  return (
    <div className="countdown" role="timer" aria-label="До начала мероприятия">
      <span className="micro muted">ДО НАЧАЛА НОЧИ</span>
      <div>
        {[
          [days, "ДНЕЙ"],
          [hours, "ЧАСОВ"],
          [mins, "МИНУТ"],
          [secs, "СЕКУНД"],
        ].map(([n, label], i) => (
          <React.Fragment key={label}>
            <span className="count-unit">
              <b>{String(n).padStart(2, "0")}</b>
              <small>{label}</small>
            </span>
            {i < 3 && <span className="count-colon">:</span>}
          </React.Fragment>
        ))}
      </div>
    </div>
  );
}
function PublicEvents() {
  const [route] = useState(() =>
    publicEventRoute(location.pathname, location.search),
  );
  useEffect(watchAttributionChoice, []);
  if (route.kind === "catalog") return <EventCatalog />;
  if (route.kind === "missing")
    return (
      <main className="loading-screen">
        <h1>Страница не найдена</h1>
        <a href="/" className="button secondary">
          Все мероприятия
        </a>
      </main>
    );
  return <EventPage route={route} />;
}

function EventPage({ route }: { route: EventLink }) {
  const [event, setEvent] = useState<EventData>();
  const [config, setConfig] = useState<Config>();
  const [error, setError] = useState("");
  const {
    ready: moonReady,
    playing: moonPlaying,
    finished: minimumElapsed,
  } = useIntroPlayback(MOON_INTRO_IMAGES, MOON_INTRO_DURATION);
  const [artworkReady, setArtworkReady] = useState(false);
  const [showIntro, setShowIntro] = useState(true);
  const [revealing, setRevealing] = useState(false);
  useEffect(() => {
    if (event) document.title = `${event.title} · ${event.venue}`;
  }, [event]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timeout = setTimeout(() => {
      controller.abort();
      setError(
        "Не удалось загрузить мероприятие. Проверьте соединение и попробуйте ещё раз.",
      );
    }, 15000);
    Promise.all([
      api<EventData[]>("/events", { signal: controller.signal }),
      route.kind === "referral"
        ? api<{ event_id: string; link_id: string }>(
            "/promotion/resolve?" +
              new URLSearchParams({
                event: route.event,
                source: route.source,
              }),
            { signal: controller.signal },
          )
        : Promise.resolve(null),
    ])
      .then(async ([events, source]) => {
        if (!active) return;
        const selected =
          route.kind === "referral" ? source?.event_id : route.value;
        const chosen =
          (route.kind === "slug" &&
            events.find((event) => event.public_slug === selected)) ||
          events.find((event) => event.id === selected);
        if (!chosen)
          throw new Error("Мероприятие не найдено или снято с публикации.");
        if (source) rememberSource(source.event_id, source.link_id);
        const canonicalPath = eventPath(chosen);
        if (
          source ||
          (route.kind === "slug" && location.pathname !== canonicalPath)
        ) {
          history.replaceState(
            history.state,
            "",
            canonicalPath +
              utmSearch(location.search) +
              (source ? "" : location.hash),
          );
        }
        const c = await api<Config>(
          "/config?" + new URLSearchParams({ event: chosen.id }),
          { signal: controller.signal },
        );
        if (!active) return;
        setEvent(chosen);
        setConfig(c);
      })
      .catch((e: Error) => {
        if (active && !controller.signal.aborted) setError(e.message);
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [route]);

  useEffect(() => {
    if (!event) return;
    // An unavailable poster must never trap the guest behind the intro.
    const timeout = setTimeout(() => setArtworkReady(true), 4000);
    return () => clearTimeout(timeout);
  }, [event]);

  useEffect(() => {
    if (!event || !config || !minimumElapsed || !artworkReady) return;
    setRevealing(true);
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timeout = setTimeout(() => setShowIntro(false), reduced ? 0 : 550);
    return () => clearTimeout(timeout);
  }, [event, config, minimumElapsed, artworkReady]);

  const introActive = showIntro && !error && event?.id === "red-moon";
  return (
    <>
      {introActive && (
        <MoonLoader
          revealing={revealing}
          ready={moonReady}
          playing={moonPlaying}
        />
      )}
      {error ? (
        <main className="loading-screen">
          <ErrorNotice text={error} />
          <button className="button primary" onClick={() => location.reload()}>
            Попробовать ещё раз
          </button>
          <a href="/" className="button secondary">
            Все мероприятия
          </a>
        </main>
      ) : event && config ? (
        <>
          <nav
            className="event-catalog-back"
            data-layout={event.layout}
            aria-label="Афиша"
            inert={introActive}
          >
            <a href="/">
              <ChevronLeft size={16} aria-hidden="true" /> Все мероприятия
            </a>
          </nav>
          <EventLanding
            event={event}
            config={config}
            introActive={introActive}
            onArtworkReady={() => setArtworkReady(true)}
          />
        </>
      ) : (
        <div className="loading-screen">
          <Spinner />
        </div>
      )}
    </>
  );
}

function EventLanding({
  event,
  config,
  introActive,
  onArtworkReady,
}: {
  event: EventData;
  config: Config;
  introActive: boolean;
  onArtworkReady: () => void;
}) {
  const [buy, setBuy] = useState(false);
  const [buyOption, setBuyOption] = useState("");
  const [paused] = useState(
    () => matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const canBuy = ticketStatus(event, Date.now()) === "open";
  const YearLanding =
    event.layout === "gastrodvor-new-year"
      ? GastrodvorNewYearLanding
      : NewYearLanding;
  if (isNewYearLayout(event.layout))
    return (
      <React.Suspense
        fallback={
          <div className="loading-screen">
            <Spinner />
          </div>
        }
      >
        <YearLanding
          event={event}
          canBuy={canBuy}
          preview={config.demo || config.paymentMode === "sandbox"}
          onBuy={(option: string) => {
            setBuyOption(option);
            setBuy(true);
          }}
        >
          <CookieNotice />
          {buy && (
            <Checkout
              event={event}
              config={config}
              initialTicketOption={buyOption}
              close={() => setBuy(false)}
            />
          )}
        </YearLanding>
      </React.Suspense>
    );
  if (event.layout === "odisseya")
    return (
      <div className="odisseya-theme">
        <OdisseyaLanding
          event={event}
          canBuy={canBuy}
          preview={config.demo}
          onBuy={() => setBuy(true)}
        />
        <CookieNotice />
        {buy && (
          <Checkout event={event} config={config} close={() => setBuy(false)} />
        )}
      </div>
    );
  return (
    <div
      className={"public-app " + (paused ? "motion-paused" : "")}
      inert={introActive}
      aria-hidden={introActive || undefined}
    >
      {(config.demo || config.paymentMode === "sandbox") && (
        <div className="preview-banner">
          <span /> ПРЕДПРОСМОТР <i />{" "}
          {config.demo
            ? "Тестовая оплата · деньги не списываются"
            : "Тестовый терминал QRM"}
        </div>
      )}
      <main>
        <section
          className={
            "hero" + (event.title === "Ночь красной луны" ? "" : " hero-custom")
          }
          aria-labelledby="event-title"
        >
          <div className="hero-art" aria-hidden="true">
            <div className="hero-scene">
              <img
                src={event.hero_image}
                alt=""
                fetchPriority="high"
                onLoad={onArtworkReady}
                onError={onArtworkReady}
              />
              {event.hero_image === "/assets/red-moon.png" && (
                <MoonScene paused={paused || introActive} />
              )}
            </div>
            <div className="mist mist-one" />
            <div className="mist mist-two" />
          </div>
          <div className="hero-side-label">
            HALLOWEEN NIGHT · {event.date.slice(0, 4)}
          </div>
          <div className="hero-copy">
            <div className="eyebrow">
              <span /> {event.subtitle}{" "}
              {event.age >= 0 && (
                <span className="age-label">{event.age}+</span>
              )}
            </div>
            <h1 id="event-title">
              {event.title === "Ночь красной луны" ? (
                <>
                  <span>НОЧЬ</span>
                  <span className="red-title">КРАСНОЙ</span>
                  <span className="last-title">ЛУНЫ</span>
                </>
              ) : (
                event.title.toUpperCase()
              )}
            </h1>
            <p className="hero-description">
              <span>Одна ночь. Одна сцена.</span>
              <span>Красная луна. Иная реальность.</span>
            </p>
            <div className="event-meta">
              <span>
                <CalendarDays size={17} />
                {dateLabel(event.date)}
              </span>
              <i />
              <span>
                <Clock3 size={17} />
                {event.time}
              </span>
            </div>
            <div className="venue-brands">
              {event.id === "red-moon" ? <EventPartners /> : <Brand />}
            </div>
            <a
              className="event-location"
              href={`https://yandex.ru/maps/?text=${encodeURIComponent(event.address)}`}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${event.venue}, ${event.address} — открыть в Яндекс Картах, новая вкладка`}
            >
              <MapPin size={18} aria-hidden="true" />
              <span className="location-copy">
                <strong>{event.venue}</strong>
                <span>{event.address}</span>
              </span>
              <ArrowUpRight size={15} aria-hidden="true" />
            </a>
            <ContactPhone />
            <div className="hero-actions">
              <button
                className="button primary ticket-cta"
                disabled={!canBuy}
                onClick={() => setBuy(true)}
              >
                <Ticket size={19} />
                {canBuy ? "Быть частью ночи" : "Продажа закрыта"}
                <ArrowUpRight size={21} />
              </button>
              <div className="hero-price">
                <strong>{money(event.price)}</strong>
                <span>за одного гостя</span>
              </div>
            </div>
          </div>
          <div className="hero-countdown">
            <Countdown event={event} />
          </div>
        </section>
        <div className="marquee" aria-hidden="true">
          <div>
            {Array.from({ length: 5 }, (_, i) => (
              <span key={i}>
                ОДНА НОЧЬ. ОДНА СЦЕНА. <i /> КРАСНАЯ ЛУНА. ИНАЯ РЕАЛЬНОСТЬ.
                <i />
              </span>
            ))}
          </div>
        </div>
        {event.id === "red-moon" && (
          <React.Suspense
            fallback={
              <div className="loading-screen">
                <Spinner />
              </div>
            }
          >
            <LandingPreviewSections
              event={event}
              canBuy={canBuy}
              onBuy={() => setBuy(true)}
            />
          </React.Suspense>
        )}
      </main>
      <CookieNotice />
      <footer className="public-footer">
        <span>Создаём поводы быть вместе.</span>
        <LegalLinks />
        <small>@ Чайка Тим, 2026</small>
      </footer>
      <div className="mobile-buy-bar" hidden={buy || introActive}>
        <div className="hero-price">
          <strong>{money(event.price)}</strong>
          <span>за одного гостя</span>
        </div>
        <button
          className="button primary"
          disabled={!canBuy}
          onClick={() => setBuy(true)}
        >
          <Ticket size={18} aria-hidden="true" />
          {canBuy ? "Купить билет" : "Продажа закрыта"}
          <ArrowUpRight size={19} aria-hidden="true" />
        </button>
      </div>
      {buy && (
        <Checkout event={event} config={config} close={() => setBuy(false)} />
      )}
    </div>
  );
}
function Checkout({
  event,
  config,
  close,
  initialTicketOption,
}: {
  event: EventData;
  config: Config;
  close: () => void;
  initialTicketOption?: string;
}) {
  const [singleQuantity, setQuantity] = useState(1),
    [loading, setLoading] = useState(false),
    [error, setError] = useState("");
  const key = useRef(crypto.randomUUID());
  const [promoInput, setPromoInput] = useState("");
  const [promoCode, setPromoCode] = useState("");
  const [ticketOption, setTicketOption] = useState(
    event.ticket_options?.find((option) => option.id === initialTicketOption)
      ?.id ||
      event.ticket_options?.[0]?.id ||
      "",
  );
  const newYearLayout = isNewYearLayout(event.layout);
  const mixed = newYearLayout && (event.ticket_options?.length || 0) > 1;
  const [counts, setCounts] = useState<Record<string, number>>(() =>
    Object.fromEntries(
      (event.ticket_options || []).map((option) => [
        option.id,
        option.id === ticketOption ? 1 : 0,
      ]),
    ),
  );
  const ticketItems = mixed
    ? (event.ticket_options || []).flatMap((option) =>
        counts[option.id]
          ? [{ ticket_option: option.id, quantity: counts[option.id] }]
          : [],
      )
    : undefined;
  const quantity = ticketItems
    ? ticketItems.reduce((sum, item) => sum + item.quantity, 0)
    : singleQuantity;
  function changeCount(id: string, delta: number) {
    setCounts((current) => {
      const next = (current[id] || 0) + delta;
      const total =
        Object.values(current).reduce((sum, count) => sum + count, 0) + delta;
      return next < 0 || total > Math.min(10, event.available)
        ? current
        : { ...current, [id]: next };
    });
  }
  const { quote, quoteError, refreshQuote } = usePriceQuote(
    event.id,
    quantity,
    promoCode,
    mixed ? "" : ticketOption,
    ticketItems,
  );
  const [legal, setLegal] = useState<LegalCatalog>();
  const [legalError, setLegalError] = useState("");
  const [accepted, setAccepted] = useState({
    terms: false,
    consent: false,
    marketing: false,
  });
  async function loadLegal() {
    setLegal(undefined);
    setLegalError("");
    setAccepted({ terms: false, consent: false, marketing: false });
    try {
      setLegal(
        await api<LegalCatalog>(
          "/legal?" + new URLSearchParams({ event_id: event.id }),
        ),
      );
    } catch (e) {
      setLegalError((e as Error).message);
    }
  }
  useEffect(() => {
    void loadLegal();
  }, []);
  const legalReady =
    legal?.checkout_ready &&
    ["terms", "consent"].every((slug) =>
      legal.documents.some((doc) => doc.slug === slug),
    );
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (
      loading ||
      !quote ||
      !legalReady ||
      !accepted.terms ||
      !accepted.consent
    )
      return;
    setLoading(true);
    setError("");
    const form = new FormData(e.currentTarget);
    try {
      const order = await api<OrderData>("/orders", {
        method: "POST",
        headers: { "Idempotency-Key": key.current },
        body: JSON.stringify({
          ...Object.fromEntries(form),
          event_id: event.id,
          quantity,
          ...(ticketItems
            ? { ticket_items: ticketItems }
            : ticketOption
              ? { ticket_option: ticketOption }
              : {}),
          expected_total: quote.total,
          ...(promoCode ? { promo_code: promoCode } : {}),
          attribution: orderAttribution(event.id),
          acceptances: Object.fromEntries(
            ["terms", "consent", "marketing"].map((slug) => [
              slug,
              {
                accepted: accepted[slug as keyof typeof accepted],
                hash: legal?.documents.find((doc) => doc.slug === slug)?.hash,
              },
            ]),
          ),
        }),
      });
      location.href = "/order/" + order.access_token;
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError && e.code === "PRICE_CHANGED") refreshQuote();
      setLoading(false);
    }
  }
  return (
    <Modal
      title={
        event.layout === "odisseya"
          ? "Билеты на «Одиссею»"
          : newYearLayout
            ? `Билеты на «${event.title}»`
            : "Ваш пропуск в ночь"
      }
      close={close}
    >
      <div className="checkout-event">
        <img src={event.hero_image} alt="" />
        <div>
          <strong>{event.title}</strong>
          <span>
            {dateLabel(event.date)} · {event.time} · {event.venue}
          </span>
        </div>
      </div>
      <form onSubmit={submit}>
        <GuestFields />
        {mixed ? (
          <TicketQuantities
            event={event}
            counts={counts}
            onChange={changeCount}
            disabled={loading}
          />
        ) : (
          <>
            <TicketOptions
              event={event}
              value={ticketOption}
              onChange={setTicketOption}
              disabled={loading}
            />
            <div className="quantity-row">
              <div>
                <strong>Количество билетов</strong>
                <span>
                  {event.price_tiers
                    ? "Стоимость зависит от ценовой ступени"
                    : `${money(event.price + (event.ticket_options?.find((option) => option.id === ticketOption)?.surcharge || 0))} за гостя`}
                </span>
              </div>
              <div className="stepper">
                <button
                  type="button"
                  aria-label="Уменьшить количество"
                  disabled={loading || quantity <= 1}
                  onClick={() => setQuantity(quantity - 1)}
                >
                  <Minus size={17} />
                </button>
                <output>{quantity}</output>
                <button
                  type="button"
                  aria-label="Увеличить количество"
                  disabled={
                    loading || quantity >= Math.min(10, event.available)
                  }
                  onClick={() => setQuantity(quantity + 1)}
                >
                  <Plus size={17} />
                </button>
              </div>
            </div>
          </>
        )}
        <div className="checkout-promo">
          <label>
            Промокод
            <input
              value={promoInput}
              maxLength={32}
              placeholder="Если у вас есть код"
              autoCapitalize="characters"
              autoComplete="off"
              disabled={loading}
              onChange={(e) => {
                setPromoInput(e.target.value);
                if (promoCode) setPromoCode("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  setPromoCode(promoInput.trim().toUpperCase());
                }
              }}
            />
          </label>
          <button
            type="button"
            className="button secondary"
            disabled={loading || !promoInput.trim()}
            onClick={() => {
              if (promoCode) {
                setPromoCode("");
                setPromoInput("");
              } else setPromoCode(promoInput.trim().toUpperCase());
            }}
          >
            {promoCode ? "Убрать" : "Применить"}
          </button>
        </div>
        <PriceBreakdown quote={quote} />
        <ErrorNotice text={quoteError || ""} />
        {quoteError && (
          <button type="button" className="text-link" onClick={refreshQuote}>
            Обновить стоимость
          </button>
        )}
        <div className="checkout-legal">
          {!legal && !legalError && (
            <p role="status" className="checkout-legal-note">
              Загружаем документы…
            </p>
          )}
          <ErrorNotice text={legalError} />
          {legal?.preview &&
            legal.documents.some((doc) => doc.status === "draft") && (
              <div className="legal-draft">
                <strong>Предварительный просмотр</strong>
                <p>
                  Документы ещё уточняются. Здесь можно проверить форму только с
                  тестовым заказом.
                </p>
              </div>
            )}
          {legal && !legalReady && (
            <p role="status" className="checkout-legal-note">
              Документы для покупки ещё готовятся. Оформление временно
              недоступно.
            </p>
          )}
          {(["terms", "consent", "marketing"] as const).map((slug) => {
            const doc = legal?.documents.find((item) => item.slug === slug);
            if (
              slug === "marketing" &&
              (!legal?.marketing_ready || event.id !== "red-moon")
            )
              return null;
            return (
              doc && (
                <label key={doc.hash} className="checkbox-label">
                  <input
                    type="checkbox"
                    name={slug}
                    required={slug !== "marketing"}
                    checked={accepted[slug]}
                    disabled={loading || !legalReady}
                    onChange={(e) =>
                      setAccepted((value) => ({
                        ...value,
                        [slug]: e.target.checked,
                      }))
                    }
                  />
                  <span>
                    {slug === "marketing" && (
                      <span className="marketing-optional">Необязательно</span>
                    )}
                    {doc.acceptance_label}{" "}
                    <a href={legalHref(doc)} target="_blank" rel="noreferrer">
                      Читать документ ↗
                    </a>
                  </span>
                </label>
              )
            );
          })}
          {legal && (
            <p className="checkout-legal-note">
              Продавец: ООО «БРИЗ», ИНН 9103090740.{" "}
              <a href="mailto:event@chaika.team">event@chaika.team</a>.<br />
              {legal.documents
                .filter((doc) => ["privacy", "cookies"].includes(doc.slug))
                .map((doc) => (
                  <React.Fragment key={doc.hash}>
                    <a href={legalHref(doc)} target="_blank" rel="noreferrer">
                      {doc.title} ↗
                    </a>
                    {" · "}
                  </React.Fragment>
                ))}
              {event.id === "red-moon" &&
                "Рекламная подписка добровольная. От неё можно отказаться в любое время."}
            </p>
          )}
          {(legalError || error) && (
            <button
              type="button"
              className="text-link"
              disabled={loading}
              onClick={loadLegal}
            >
              Обновить документы
            </button>
          )}
        </div>
        <div className="checkout-total">
          <span>К оплате</span>
          <strong>{quote ? money(quote.total) : "—"}</strong>
        </div>
        <ErrorNotice text={error} />
        {(config.demo || config.paymentMode === "sandbox") && (
          <p className="demo-note">
            {config.demo
              ? "Демонстрационный заказ. Деньги не списываются."
              : "Тестовый терминал QRM. Этот заказ не является рабочей продажей."}
          </p>
        )}
        <button
          className="button primary full"
          disabled={
            loading ||
            !quote ||
            !config.paymentReady ||
            !legalReady ||
            !accepted.terms ||
            !accepted.consent
          }
        >
          {loading ? <Spinner /> : <ShieldCheck size={18} />}{" "}
          {config.paymentReady
            ? config.demo
              ? "Перейти к тестовой оплате"
              : "Оплатить через СБП"
            : "Оплата ещё не подключена"}
          <ArrowRight size={18} />
        </button>
        <div className="checkout-foot">
          <Smartphone size={13} /> СБП · Быстро и без ввода номера карты
        </div>
      </form>
    </Modal>
  );
}
function OrderPage() {
  const access = location.pathname.split("/")[2];
  const [showIntro, setShowIntro] = useState(
    () => new URLSearchParams(location.search).get("intro") !== "skip",
  );
  const [order, setOrder] = useState<OrderData>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function load() {
    try {
      const loaded = await api<OrderData>("/orders/" + access);
      setOrder(loaded);
      document.title = `${loaded.event.title} · Заказ`;
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  useEffect(() => {
    load();
    const refresh = () => {
      if (!document.hidden) load();
    };
    window.addEventListener("pageshow", refresh);
    document.addEventListener("visibilitychange", refresh);
    const t = setInterval(() => {
      if (!document.hidden) load();
    }, 4000);
    return () => {
      clearInterval(t);
      window.removeEventListener("pageshow", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [access]);
  const singleTicketPath =
    order?.status === "paid" &&
    !order.voided_at &&
    !order.is_test &&
    order.tickets.length > 0
      ? "/ticket/" + order.tickets[0].code
      : null;
  useEffect(() => {
    if (singleTicketPath) location.replace(singleTicketPath);
  }, [singleTicketPath]);
  const introActive = Boolean(
    showIntro &&
      order?.status === "paid" &&
      !order.voided_at &&
      !order.is_test &&
      order.event.id === "red-moon" &&
      order.tickets.length > 1,
  );
  async function demoPay() {
    setBusy(true);
    try {
      await api("/orders/" + access + "/demo-pay", {
        method: "POST",
        body: "{}",
      });
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (singleTicketPath) return <Spinner />;
  return (
    <>
      {introActive && (
        <CinematicIntro
          ticketUrl={location.pathname + "?intro=skip"}
          onComplete={() => setShowIntro(false)}
        />
      )}
      <div
        className={
          "order-page" +
          (order?.event.layout === "odisseya" ? " odisseya-theme" : "")
        }
        inert={introActive}
        aria-hidden={introActive || undefined}
      >
        <header className="simple-header">
          {order && order.event.id !== "red-moon" ? (
            <strong>{order.event.venue}</strong>
          ) : (
            <Brand />
          )}
          <a href={order ? eventPath(order.event) : "/"} className="text-link">
            <ChevronLeft size={16} />
            На афишу
          </a>
        </header>
        <main className="order-main">
          <ErrorNotice text={error} />
          {!order ? (
            <Spinner />
          ) : order.voided_at || order.is_test ? (
            <div className="payment-box">
              <h1>
                {order.voided_at ? "Билеты аннулированы" : "Тестовый заказ"}
              </h1>
              <p>По этому заказу вход недоступен. История оплаты сохранена.</p>
              <p>
                Для вопросов и возврата:{" "}
                <a href="mailto:event@chaika.team">event@chaika.team</a>.
              </p>
              <span className="order-reference">
                Заказ {order.id.slice(0, 8).toUpperCase()}
              </span>
            </div>
          ) : order.status === "paid" ? (
            <>
              <div className="success-icon">
                <Check />
              </div>
              <span className="eyebrow quiet">
                ДО ВСТРЕЧИ ПОД КРАСНОЙ ЛУНОЙ
              </span>
              <h1>Эта ночь — ваша.</h1>
              <p className="muted">
                {order.first_name},{" "}
                {order.quantity === 1
                  ? "ваш билет готов"
                  : "ваши билеты готовы"}
                . Покажите QR на входе.
              </p>
              {order.mode !== "live" && (
                <div className="demo-note">
                  Тестовые билеты · оплата не проводилась
                </div>
              )}
              <div className="tickets-grid">
                {order.tickets.map((t) => (
                  <TicketCard
                    key={t.code}
                    ticket={t}
                    event={order.event}
                    name={`${order.first_name} ${order.last_name}`}
                    demo={order.mode !== "live"}
                    quantity={order.quantity}
                    ticketLabel={order.ticket_label}
                  />
                ))}
              </div>
              <button
                className="button primary print-action"
                onClick={() => window.print()}
              >
                <Download size={18} />
                Сохранить / распечатать билеты
              </button>
              <div className="delivery-info">
                {order.delivery
                  .filter((d) => d.channel !== "telegram")
                  .map((d) => (
                    <span key={d.channel}>
                      {d.channel === "email" ? (
                        <Mail size={16} />
                      ) : (
                        <Smartphone size={16} />
                      )}{" "}
                      {d.channel === "email" ? "Почта" : "СМС"}:{" "}
                      {d.status === "delivered"
                        ? "доставлено"
                        : d.status === "failed"
                          ? "не доставлено"
                          : ["sent", "submitted"].includes(d.status)
                            ? "передано сервису"
                            : d.status === "disabled"
                              ? "отправка не подключена"
                              : d.status === "unknown"
                                ? "нужна проверка отправки"
                                : "ожидает отправки"}
                    </span>
                  ))}
              </div>
            </>
          ) : (
            <div className="payment-panel">
              <span className="eyebrow quiet">ПОЧТИ ТАМ / ОПЛАТА</span>
              <h1>
                {["pending", "creating"].includes(order.status)
                  ? "До встречи один шаг."
                  : statusLabel[order.status]}
              </h1>
              <p>
                {order.event.title} · {order.quantity} бил. ·{" "}
                {money(order.total)}
              </p>
              {order.ticket_label && <p>{order.ticket_label}</p>}
              {order.status === "pending" && (
                <>
                  {order.mode === "demo" ? (
                    <div className="demo-payment">
                      <ShieldCheck size={38} />
                      <h3>Тестовая оплата через СБП</h3>
                      <p>
                        В рабочей версии здесь будет QR QRM и кнопка перехода в
                        банк. Сейчас можно проверить выпуск билетов без списания
                        денег.
                      </p>
                      <button
                        className="button primary"
                        disabled={busy}
                        onClick={demoPay}
                      >
                        {busy ? <Spinner /> : <Check size={18} />}Симулировать
                        успешную оплату
                      </button>
                    </div>
                  ) : (
                    <>
                      <img
                        className="payment-qr"
                        src={order.qr_image || ""}
                        alt="QR для оплаты через СБП"
                      />
                      <a
                        className="button primary"
                        href={order.payment_url || "#"}
                      >
                        Открыть приложение банка
                        <ArrowUpRight size={18} />
                      </a>
                      <p className="muted">
                        Страница обновится после подтверждения оплаты.
                      </p>
                      <p className="micro">
                        Если окно оплаты закрылось, вернитесь на эту страницу.
                      </p>
                    </>
                  )}
                </>
              )}
              {order.status === "creating" && <Spinner />}
              {order.status === "unknown" && (
                <p>
                  Проверяем результат создания платежа. Не оплачивайте заказ
                  повторно: свяжитесь с организатором и назовите номер{" "}
                  {order.id.slice(0, 8)}.
                </p>
              )}
              {["expired", "cancelled", "failed"].includes(order.status) && (
                <a href={eventPath(order.event)} className="button secondary">
                  Вернуться к мероприятию
                </a>
              )}
              {order.status === "paid_review" && (
                <p>
                  Платёж подтверждён после завершения резерва. Организатор
                  проверит наличие мест и свяжется с вами.
                </p>
              )}
              <span className="order-reference">
                Заказ {order.id.slice(0, 8).toUpperCase()}
              </span>
            </div>
          )}
          <MarketingLink url={order?.unsubscribe_url} />
        </main>
      </div>
    </>
  );
}
function SingleTicket() {
  const [showIntro, setShowIntro] = useState(
    () => new URLSearchParams(location.search).get("intro") !== "skip",
  );
  useEffect(() => {
    const url = new URL(location.href);
    if (url.searchParams.get("intro") !== "skip") return;
    // Legacy direct-to-ticket links skip this visit only, not every reload.
    url.searchParams.delete("intro");
    history.replaceState(
      history.state,
      "",
      url.pathname + url.search + url.hash,
    );
  }, []);
  const [data, setData] = useState<
      TicketData & {
        event: EventData;
        first_name: string;
        last_name: string;
        mode: string;
        unsubscribe_url: string | null;
      }
    >(),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    let loaded = false;
    const load = () =>
      api<
        TicketData & {
          event: EventData;
          first_name: string;
          last_name: string;
          mode: string;
          unsubscribe_url: string | null;
        }
      >("/tickets/" + location.pathname.split("/")[2])
        .then((ticket) => {
          if (!active) return;
          loaded = true;
          setData(ticket);
          document.title = `${ticket.event.title} · Билет`;
          setError("");
        })
        .catch((e) => {
          if (active)
            setError(
              loaded
                ? `Не удалось обновить статус билета. ${e.message}`
                : e.message,
            );
        });
    const refresh = () => {
      if (!document.hidden) void load();
    };
    void load();
    const timer = setInterval(refresh, 15000);
    window.addEventListener("pageshow", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("pageshow", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  const hasRemaining =
    data && (data.group ? data.group.remaining > 0 : !data.used_at);
  const introActive = Boolean(
    showIntro && data && data.event.id === "red-moon" && hasRemaining && !error,
  );
  return (
    <>
      {introActive && data && (
        <CinematicIntro
          ticketUrl={location.pathname + "?intro=skip"}
          onComplete={() => setShowIntro(false)}
        />
      )}
      <div
        className={
          "single-ticket-page" +
          (data?.event.layout === "odisseya" ? " odisseya-theme" : "")
        }
        inert={introActive}
        aria-hidden={introActive || undefined}
      >
        <ErrorNotice text={error} />
        {data ? (
          <>
            <TicketCard
              ticket={data}
              event={data.event}
              name={data.first_name + " " + data.last_name}
              demo={data.mode !== "live"}
            />
            <button className="button secondary" onClick={() => window.print()}>
              <Download size={16} />
              Сохранить билет
            </button>
            <MarketingLink url={data.unsubscribe_url} />
            {data.event.id === "red-moon" && hasRemaining && (
              <button
                className="cinema-ticket-replay"
                onClick={() => setShowIntro(true)}
              >
                Повторить интро <ArrowUpRight size={14} aria-hidden="true" />
              </button>
            )}
          </>
        ) : (
          !error && <Spinner />
        )}
      </div>
    </>
  );
}
export default function App() {
  const path = location.pathname;
  return path === "/team" ? (
    <Team />
  ) : path === "/legal" || path.startsWith("/legal/") ? (
    <LegalPage />
  ) : path.startsWith("/unsubscribe/") ? (
    <UnsubscribePage />
  ) : path.startsWith("/admin") ||
    path.startsWith("/checkin") ||
    path.startsWith("/wristbands") ? (
    <Admin />
  ) : path.startsWith("/order/") ? (
    <OrderPage />
  ) : path.startsWith("/ticket/") ? (
    <SingleTicket />
  ) : (
    <PublicEvents />
  );
}
