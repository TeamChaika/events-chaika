import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowUpRight,
  CalendarDays,
  Ticket,
  ScanLine,
  LogOut,
  Plus,
  Search,
  Pencil,
  Settings2,
  Users,
  ArrowLeft,
  Check,
  X,
  Camera,
  RefreshCw,
  Gift,
  Banknote,
  CircleDollarSign,
  Send,
  FileCheck2,
} from "lucide-react";
import { Brand, ErrorNotice, Spinner, Modal, GuestFields } from "./ui";
import { PaymentSettings } from "./PaymentSettings";
import {
  PriceSchedule,
  PriceBreakdown,
  usePriceQuote,
  TicketOptions,
} from "./Pricing";
import { GuestSearch } from "./GuestSearch";
import { AcceptanceHistory } from "./Legal";
import { OrderManagement } from "./OrderManagement";
import { AdminPricing } from "./AdminPricing";
import { StaffAccounts } from "./StaffAccounts";
import {
  api,
  eventPath,
  ApiError,
  money,
  dateLabel,
  statusLabel,
  methodLabel,
  type EventData,
} from "./types";
type AdminOrder = {
  ticket_label?: string;
  id: string;
  event_id: string;
  first_name: string;
  last_name: string;
  phone: string;
  email: string;
  quantity: number;
  checked_count: number;
  total: number;
  status: string;
  method: string;
  mode: string;
  created_at: string;
  title: string;
  access_token: string;
  diagnostic: string | null;
  source_label: string | null;
  source_path: string | null;
  is_test: number;
  voided_at: string | null;
  void_reason: string | null;
};
type Delivery = {
  id: string;
  order_id: string;
  channel: string;
  kind: string;
  status: string;
  attempts: number;
  error: string | null;
  provider_id: string | null;
};
type AdminEvent = EventData & { telegram_chat_id?: string | null };
type Overview = {
  events: AdminEvent[];
  orders: AdminOrder[];
  stats: { sold: number; checked: number; revenue: number };
  integrations: {
    qrm: boolean;
    mode: string;
    telegram: boolean;
    email: boolean;
    sms: boolean;
  };
  deliveries: Delivery[];
};
type StaffIdentity = {
  role: string | null;
  staff_id: string | null;
  display_name: string | null;
};
const gastrodvorPoster = "/assets/gastrodvor-new-year/poster.webp";
const standardPoster = "/assets/red-moon.png";
const gastrodvorTicketOptions = [
  { id: "child", label: "Детский · 3–12 лет", surcharge: 0 },
  { id: "basic", label: "Базовый", surcharge: 800000 },
  { id: "premium", label: "Премиум", surcharge: 1300000 },
  { id: "teen", label: "Подростковый · 13–17 лет", surcharge: 300000 },
];

export function Admin() {
  const requestedWristbands = location.pathname.startsWith("/wristbands");
  const requestedDoor =
    location.pathname.startsWith("/checkin") || requestedWristbands;
  const [role, setRole] = useState<string | null | undefined>(),
    [identity, setIdentity] = useState<StaffIdentity | null>(null),
    [sharedLogin, setSharedLogin] = useState(false),
    [personalLogin, setPersonalLogin] = useState(false),
    [legacyDoorLogin, setLegacyDoorLogin] = useState(false),
    [demo, setDemo] = useState(false),
    [data, setData] = useState<Overview>(),
    [tab, setTab] = useState(
      requestedWristbands ? "wristbands" : requestedDoor ? "checkin" : "events",
    ),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [edit, setEdit] = useState<AdminEvent | "new" | null>(null),
    [pricing, setPricing] = useState<EventData | null>(null),
    [issue, setIssue] = useState(false),
    [acceptanceOrder, setAcceptanceOrder] = useState<AdminOrder | null>(null),
    [managedOrder, setManagedOrder] = useState<AdminOrder | null>(null),
    [showArchived, setShowArchived] = useState(false),
    [search, setSearch] = useState("");
  async function load() {
    try {
      setData(await api<Overview>("/admin/overview"));
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const visibleOrders = (data?.orders || []).filter(
    (o) =>
      (showArchived ||
        (!o.is_test && !o.voided_at && (demo || o.mode === "live"))) &&
      `${o.first_name} ${o.last_name} ${o.phone} ${o.email}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const demoLogin =
    demo && !personalLogin && (!requestedDoor || legacyDoorLogin);
  useEffect(() => {
    api<StaffIdentity & { demo: boolean; legacy_door_login: boolean }>("/auth")
      .then((a) => {
        setRole(a.role);
        setIdentity(a);
        setDemo(a.demo);
        setLegacyDoorLogin(a.legacy_door_login);
        if (a.role === "door")
          setTab(requestedWristbands ? "wristbands" : "checkin");
        if (a.role) load();
      })
      .catch((e) => setError(e.message));
  }, []);
  async function login(e: FormEvent<HTMLFormElement>, asDemo = false) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const f = new FormData(e.currentTarget);
    try {
      const a = await api<StaffIdentity>("/auth/login", {
        method: "POST",
        body: JSON.stringify({
          role: requestedDoor ? "door" : "admin",
          username: sharedLogin || asDemo ? undefined : f.get("username"),
          password: f.get("password") || undefined,
          demo: asDemo,
        }),
      });
      setRole(a.role);
      setIdentity(a);
      setTab(
        a.role === "door"
          ? requestedWristbands
            ? "wristbands"
            : "checkin"
          : requestedDoor
            ? tab
            : "events",
      );
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (role === undefined)
    return (
      <div className="loading-screen">
        <Brand />
        <Spinner />
        <ErrorNotice text={error} />
      </div>
    );
  if (!role)
    return (
      <div className="login-page">
        <Brand />
        <div className="login-card">
          <span className="eyebrow quiet">
            {requestedDoor ? "КОМАНДА НА ВХОДЕ" : "ЗА КУЛИСАМИ СОБЫТИЙ"}
          </span>
          <h1>
            {requestedWristbands
              ? "Выдача браслетов"
              : requestedDoor
                ? "Проверка билетов"
                : "Вход для организатора"}
          </h1>
          <p className="muted">
            {requestedWristbands
              ? "Отмечайте выданные браслеты отдельно от прохода гостей."
              : requestedDoor
                ? "Впускайте гостей с помощью камеры телефона."
                : "Всё, чтобы ваша ночь прошла идеально."}
          </p>
          <form onSubmit={(e) => login(e, demoLogin)}>
            {!demoLogin && (
              <>
                {!sharedLogin && (
                  <label>
                    Логин
                    <input
                      name="username"
                      autoComplete="username"
                      autoCapitalize="none"
                      spellCheck={false}
                      maxLength={48}
                      required
                      autoFocus
                    />
                  </label>
                )}
                <label>
                  Пароль
                  <input
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    required
                    maxLength={128}
                    autoFocus={sharedLogin}
                  />
                </label>
              </>
            )}
            <ErrorNotice text={error} />
            {demo && (
              <div className="demo-note">
                Локальный предпросмотр. Доступ открыт для проверки функций.
              </div>
            )}
            <button className="button primary full" disabled={busy}>
              {busy ? <Spinner /> : demoLogin ? "Открыть демо-панель" : "Войти"}
              <ArrowUpRight size={18} />
            </button>
          </form>
          {demo && (!requestedDoor || legacyDoorLogin) && (
            <button
              type="button"
              className="text-link"
              onClick={() => {
                setPersonalLogin(!personalLogin);
                setError("");
              }}
            >
              {personalLogin ? "Вход в демо-панель" : "Войти как сотрудник"}
            </button>
          )}
          {!demo && (!requestedDoor || legacyDoorLogin) && (
            <button
              type="button"
              className="text-link"
              onClick={() => {
                setSharedLogin(!sharedLogin);
                setError("");
              }}
            >
              {sharedLogin
                ? "Войти как сотрудник"
                : requestedDoor
                  ? "Вход по общему паролю сканера"
                  : "Вход владельца по прежнему паролю"}
            </button>
          )}
          <a className="text-link" href="/">
            <ArrowLeft size={15} />
            Вернуться на сайт
          </a>
        </div>
      </div>
    );
  return (
    <div className="admin-app">
      <aside className="admin-sidebar">
        <Brand />
        <div className="workspace-label">
          <span className="workspace-avatar">Ч</span>
          <div>
            Кабинет организатора
            <small>
              {demo ? "Демонстрационный режим" : "Управление событиями"}
            </small>
          </div>
        </div>
        <nav>
          {(role === "admin"
            ? [
                ["events", "Мероприятия", CalendarDays],
                ["orders", "Заказы и билеты", Ticket],
                ["checkin", "Контроль входа", ScanLine],
                ["wristbands", "Выдача браслетов", Ticket],
                ["staff", "Сотрудники", Users],
                ["settings", "Подключения", Settings2],
              ]
            : [
                ["checkin", "Контроль входа", ScanLine],
                ["wristbands", "Выдача браслетов", Ticket],
              ]
          ).map(([key, title, Icon]) => {
            const I = Icon as typeof CalendarDays;
            return (
              <button
                aria-label={title as string}
                className={tab === key ? "active" : ""}
                key={key as string}
                onClick={() => {
                  setTab(key as string);
                  setError("");
                }}
              >
                <I size={19} />
                {title as string}
                {tab === key && <span />}
              </button>
            );
          })}
        </nav>
        <div className="sidebar-bottom">
          {role === "admin" && (
            <a href="/team">
              Продажи и источники <ArrowUpRight size={16} />
            </a>
          )}
          <a href="/" target="_blank" rel="noreferrer">
            Открыть сайт <ArrowUpRight size={16} />
          </a>
          <button
            aria-label="Выйти"
            onClick={async () => {
              try {
                await api("/auth/logout", { method: "POST", body: "{}" });
                setRole(null);
                setIdentity(null);
                setData(undefined);
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          >
            <LogOut size={16} />
            Выйти
          </button>
        </div>
      </aside>
      <div className="admin-main">
        <header className="admin-topbar">
          <span>
            Пространство событий{" "}
            <span className="muted">
              /{" "}
              {tab === "events"
                ? "Афиша"
                : tab === "orders"
                  ? "Билеты"
                  : tab === "checkin"
                    ? "Вход"
                    : tab === "wristbands"
                      ? "Браслеты"
                      : tab === "staff"
                        ? "Сотрудники"
                        : "Сервисы"}
            </span>
          </span>
          <span className="admin-profile">
            <i />
            {identity?.display_name ||
              (role === "door" ? "Контролёр" : "Администратор")}
          </span>
        </header>
        <main className="admin-content">
          <ErrorNotice text={error} />
          {!data ? (
            <Spinner />
          ) : (
            <>
              {tab === "events" && (
                <>
                  <div className="page-heading">
                    <div>
                      <span className="micro muted">
                        ВАША СЛЕДУЮЩАЯ БОЛЬШАЯ НОЧЬ
                      </span>
                      <h1>
                        Мероприятия
                        <span className="count-badge">
                          {data.events.length}
                        </span>
                      </h1>
                      <p>
                        Создавайте события, управляйте билетами и встречайте
                        гостей.
                      </p>
                    </div>
                    <button
                      className="button primary"
                      onClick={() => setEdit("new")}
                    >
                      <Plus size={18} />
                      Создать событие
                    </button>
                  </div>
                  <Stats data={data} />
                  <div className="admin-section-title">
                    <h2>Ваша афиша</h2>
                    <span>{data.events.length} мероприятий</span>
                  </div>
                  <div className="admin-event-grid">
                    {data.events.map((event) => (
                      <article className="admin-event-card" key={event.id}>
                        <div className="event-card-art">
                          <img src={event.hero_image} alt="" />
                          <span
                            className={
                              "status-pill " +
                              (event.published ? "paid" : "neutral")
                            }
                          >
                            {event.published ? "Опубликовано" : "Черновик"}
                          </span>
                          <span className="event-card-date">
                            {new Date(event.date + "T12:00:00").getDate()}
                            <small>
                              {new Date(event.date + "T12:00:00")
                                .toLocaleString("ru-RU", { month: "short" })
                                .replace(".", "")}
                            </small>
                          </span>
                          <h2>{event.title}</h2>
                        </div>
                        <div className="event-card-body">
                          <span className="muted">
                            <CalendarDays size={14} />
                            {dateLabel(event.date)} · {event.time}
                            <span className="meta-divider">/</span>
                            {event.venue}
                          </span>
                          <div className="event-card-numbers">
                            <div>
                              <small>Стоимость билета</small>
                              <strong>{money(event.price)}</strong>
                            </div>
                            <div>
                              <small>Продано и в резерве</small>
                              <strong>
                                {event.capacity - event.available}
                                <span> / {event.capacity}</span>
                              </strong>
                            </div>
                          </div>
                          <div className="capacity-bar">
                            <span
                              style={{
                                width:
                                  Math.min(
                                    100,
                                    ((event.capacity - event.available) /
                                      event.capacity) *
                                      100,
                                  ) + "%",
                              }}
                            />
                          </div>
                          <div className="event-card-actions">
                            <button
                              className="button secondary"
                              onClick={() => setPricing(event)}
                            >
                              <CircleDollarSign size={15} />
                              Билеты и цены
                            </button>
                            <button
                              className="button secondary"
                              onClick={() => setEdit(event)}
                            >
                              <Pencil size={15} />
                              Редактировать
                            </button>
                            <a
                              href={eventPath(event)}
                              className="icon-button"
                              aria-label={"Открыть " + event.title}
                              target="_blank"
                              rel="noreferrer"
                            >
                              <ArrowUpRight size={20} />
                            </a>
                          </div>
                        </div>
                      </article>
                    ))}
                    <button
                      className="new-event-card"
                      onClick={() => setEdit("new")}
                    >
                      <span>
                        <Plus size={28} />
                      </span>
                      <strong>Повод собраться вместе</strong>
                      <small>Добавьте новое мероприятие</small>
                    </button>
                  </div>
                  {demo && (
                    <div className="admin-hint">
                      Цена 5 000 ₽ задана вами. Время 20:00 и лимит 200 гостей —
                      тестовые значения, их можно изменить в карточке.
                    </div>
                  )}
                </>
              )}
              {tab === "orders" && (
                <>
                  <div className="page-heading">
                    <div>
                      <span className="micro muted">
                        КАЖДЫЙ ГОСТЬ НА СВОЁМ МЕСТЕ
                      </span>
                      <h1>Заказы и билеты</h1>
                      <p>Оплаты, пригласительные и продажи в заведении.</p>
                    </div>
                    <button
                      className="button primary"
                      onClick={() => setIssue(true)}
                    >
                      <Plus size={18} />
                      Выпустить билеты
                    </button>
                  </div>
                  <Stats data={data} />
                  <div className="table-toolbar">
                    <label className="search-field">
                      <Search size={17} />
                      <input
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Имя, телефон или почта"
                      />
                    </label>
                    <button className="button secondary" onClick={load}>
                      <RefreshCw size={15} />
                      Обновить
                    </button>
                  </div>
                  <label className="checkbox-label order-archive-filter">
                    <input
                      type="checkbox"
                      checked={showArchived}
                      onChange={(e) => setShowArchived(e.target.checked)}
                    />
                    <span>Показать тестовые и аннулированные заказы</span>
                  </label>
                  <div className="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>Гость</th>
                          <th>Мероприятие</th>
                          <th>Билетов</th>
                          <th>Сумма</th>
                          <th>Способ</th>
                          <th>Статус</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {visibleOrders.map((o) => (
                          <tr key={o.id}>
                            <td>
                              <strong>
                                {o.first_name} {o.last_name}
                              </strong>
                              <small>{o.phone}</small>
                              <small>{o.email}</small>
                              {o.source_label && (
                                <small>Источник: {o.source_label}</small>
                              )}
                            </td>
                            <td>
                              {o.title}
                              <small>
                                {new Date(o.created_at).toLocaleString("ru-RU")}
                              </small>
                            </td>
                            <td>
                              {o.quantity}
                              {o.ticket_label && (
                                <small>{o.ticket_label}</small>
                              )}
                              {o.status === "paid" && (
                                <small>
                                  Вошли {o.checked_count} из {o.quantity}
                                </small>
                              )}
                            </td>
                            <td>
                              {money(o.total)}
                              {(o.mode !== "live" || Boolean(o.is_test)) && (
                                <small>Тестовый заказ</small>
                              )}
                            </td>
                            <td>{methodLabel[o.method]}</td>
                            <td>
                              <span className={"status-pill " + o.status}>
                                {statusLabel[o.status]}
                              </span>
                              {o.voided_at && (
                                <small>Проходы аннулированы</small>
                              )}
                              {o.diagnostic && (
                                <small className="diagnostic">
                                  {o.diagnostic}
                                </small>
                              )}
                            </td>
                            <td>
                              <a
                                href={"/order/" + o.access_token}
                                target="_blank"
                                rel="noreferrer"
                                className="icon-button"
                                aria-label="Открыть заказ"
                              >
                                <ArrowUpRight size={19} />
                              </a>
                              <button
                                className="icon-button"
                                aria-label={`Подтверждения ${o.first_name} ${o.last_name}`}
                                title="Принятые документы"
                                onClick={() => setAcceptanceOrder(o)}
                              >
                                <FileCheck2 size={18} />
                              </button>
                              <button
                                className="icon-button"
                                aria-label={`Управление заказом ${o.first_name} ${o.last_name}`}
                                title="Тестовый заказ и аннулирование"
                                onClick={() => setManagedOrder(o)}
                              >
                                <Settings2 size={18} />
                              </button>
                              {!["paid", "paid_review"].includes(o.status) &&
                                o.mode !== "demo" && (
                                  <button
                                    className="icon-button"
                                    aria-label="Перепроверить оплату"
                                    onClick={async () => {
                                      try {
                                        await api(
                                          "/admin/orders/" + o.id + "/recheck",
                                          { method: "POST", body: "{}" },
                                        );
                                        load();
                                      } catch (e) {
                                        setError((e as Error).message);
                                      }
                                    }}
                                  >
                                    <RefreshCw size={16} />
                                  </button>
                                )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {data.orders.length > 0 && !visibleOrders.length && (
                      <div className="empty-state">
                        <p>Нет заказов с выбранными фильтрами.</p>
                        <button
                          className="text-link"
                          onClick={() => {
                            setShowArchived(true);
                            setSearch("");
                          }}
                        >
                          Сбросить фильтры
                        </button>
                      </div>
                    )}
                    {!data.orders.length && (
                      <div className="empty-state">
                        <Ticket size={34} />
                        <h3>Первые гости уже на подходе</h3>
                        <p>Здесь появятся заказы после оформления билетов.</p>
                        <button
                          className="text-link"
                          onClick={() => setIssue(true)}
                        >
                          Выпустить приглашение
                          <ArrowUpRight size={15} />
                        </button>
                      </div>
                    )}
                    {data.orders.length > 0 &&
                      !data.orders.some((o) =>
                        `${o.first_name} ${o.last_name} ${o.phone} ${o.email}`
                          .toLowerCase()
                          .includes(search.toLowerCase()),
                      ) && <div className="empty-state">Ничего не найдено</div>}
                  </div>
                </>
              )}
              {(tab === "checkin" || tab === "wristbands") && (
                <>
                  <div className="page-heading">
                    <div>
                      <span className="micro muted">
                        ДОБРО ПОЖАЛОВАТЬ В НОЧЬ
                      </span>
                      <h1>
                        {tab === "wristbands"
                          ? "Выдача браслетов"
                          : "Контроль входа"}
                      </h1>
                      <p>
                        {tab === "wristbands"
                          ? "Сканируйте QR билета и укажите количество фактически выданных браслетов. Выдача не отмечает проход."
                          : "Сканируйте QR или найдите гостя. Для группы выберите количество."}
                      </p>
                    </div>
                    <span className="connection-label">
                      <i />
                      Проверка по серверу
                    </span>
                  </div>
                  <Checkin
                    key={tab}
                    wristbands={tab === "wristbands"}
                    events={data.events}
                    onChecked={load}
                  />
                </>
              )}
              {tab === "settings" && (
                <>
                  <div className="page-heading">
                    <div>
                      <span className="micro muted">ВСЁ РАБОТАЕТ ВМЕСТЕ</span>
                      <h1>Подключения</h1>
                      <p>Состояние оплаты и доставки билетов.</p>
                    </div>
                  </div>
                  <div className="integration-grid">
                    {[
                      [
                        "QRM · СБП",
                        "Оплата и серверная сверка",
                        data.integrations.qrm,
                        CircleDollarSign,
                      ],
                      [
                        "Telegram",
                        "Уведомления о заказах и оплатах",
                        data.integrations.telegram,
                        Send,
                      ],
                      [
                        "Электронная почта",
                        "Билеты с QR через SMTP",
                        data.integrations.email,
                        Ticket,
                      ],
                      [
                        "СМС · SMS Aero",
                        "Ссылка на все билеты",
                        data.integrations.sms,
                        Send,
                      ],
                    ].map(([name, desc, enabled, Icon]) => {
                      const I = Icon as typeof Ticket;
                      return (
                        <article
                          className="integration-card"
                          key={name as string}
                        >
                          <I size={25} />
                          <h3>{name as string}</h3>
                          <p>{desc as string}</p>
                          <span
                            className={
                              "status-pill " + (enabled ? "paid" : "neutral")
                            }
                          >
                            {enabled ? "Настроено" : "Не подключено"}
                          </span>
                        </article>
                      );
                    })}
                  </div>
                  <div className="admin-hint">
                    {demo
                      ? "Сейчас действует демо-режим. Настоящие платежи и отправки отключены."
                      : "Здесь можно проверить подключения сервисов и сохранить ключ терминала «Ливадия»."}{" "}
                    Сохранённые ключи скрыты.
                  </div>
                  {!demo && (
                    <div className="integration-actions">
                      <button
                        className="button secondary"
                        onClick={async () => {
                          try {
                            const m = await api<{
                              firm_name: string;
                              requires_receipt: boolean;
                            }>("/admin/qrm/check", {
                              method: "POST",
                              body: "{}",
                            });
                            setError("");
                            alert(
                              `Терминал: ${m.firm_name}. Чеки: ${m.requires_receipt ? "включены" : "выключены"}.`,
                            );
                          } catch (e) {
                            setError((e as Error).message);
                          }
                        }}
                      >
                        Проверить терминал QRM
                      </button>
                      <button
                        className="button secondary"
                        onClick={async () => {
                          try {
                            await api("/admin/smsaero/check", {
                              method: "POST",
                              body: "{}",
                            });
                            setError("");
                            alert(
                              "Авторизация SMS Aero подтверждена. СМС не отправлялась.",
                            );
                          } catch (e) {
                            setError((e as Error).message);
                          }
                        }}
                      >
                        Проверить SMS Aero
                      </button>
                    </div>
                  )}
                  <PaymentSettings />
                  <div className="admin-section-title">
                    <h2>Доставка сообщений</h2>
                    <button
                      className="icon-button"
                      aria-label="Обновить"
                      onClick={load}
                    >
                      <RefreshCw size={17} />
                    </button>
                  </div>
                  <div className="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>Заказ</th>
                          <th>Канал</th>
                          <th>Статус</th>
                          <th>Подробности</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {data.deliveries.map((d) => (
                          <tr key={d.id}>
                            <td>{d.order_id.slice(0, 8)}</td>
                            <td>{d.channel}</td>
                            <td>
                              {
                                (
                                  {
                                    sent: "Передано сервису",
                                    submitted: "Передано SMS Aero",
                                    delivered: "Доставлено",
                                    failed: "Не доставлено",
                                    disabled: "Отключено",
                                    pending: "В очереди",
                                    waiting_chat: "Ожидаем подтверждения чата",
                                    waiting_message:
                                      "Нужно проверить сообщение",
                                    retry: "Повтор",
                                    sending: "Отправляется",
                                    unknown: "Нужна проверка",
                                  } as Record<string, string>
                                )[d.status]
                              }
                            </td>
                            <td>{d.error || "—"}</td>
                            <td>
                              {[
                                "disabled",
                                "retry",
                                "unknown",
                                "failed",
                              ].includes(d.status) && (
                                <button
                                  className="icon-button"
                                  aria-label={
                                    d.provider_id && d.status === "unknown"
                                      ? "Проверить доставку"
                                      : "Повторить отправку"
                                  }
                                  onClick={async () => {
                                    if (
                                      d.status === "unknown" &&
                                      !d.provider_id &&
                                      !confirm(
                                        "Вы проверили сервис и убедились, что сообщение не было отправлено? Повтор может создать дубликат.",
                                      )
                                    )
                                      return;
                                    try {
                                      await api(
                                        "/admin/deliveries/" + d.id + "/retry",
                                        {
                                          method: "POST",
                                          body: JSON.stringify({
                                            confirm: true,
                                          }),
                                        },
                                      );
                                      load();
                                    } catch (e) {
                                      setError((e as Error).message);
                                    }
                                  }}
                                >
                                  <RefreshCw size={16} />
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {!data.deliveries.length && (
                      <div className="empty-state">
                        <Send size={28} />
                        <p>Сообщения появятся после первого заказа.</p>
                      </div>
                    )}
                  </div>
                </>
              )}
              {tab === "staff" && role === "admin" && (
                <StaffAccounts currentId={identity?.staff_id || null} />
              )}
            </>
          )}
        </main>
      </div>
      {acceptanceOrder && (
        <Modal
          title="Принятые документы"
          close={() => setAcceptanceOrder(null)}
        >
          <p className="legal-copy">
            {acceptanceOrder.first_name} {acceptanceOrder.last_name}
          </p>
          <AcceptanceHistory orderId={acceptanceOrder.id} />
        </Modal>
      )}
      {managedOrder && (
        <OrderManagement
          order={managedOrder}
          close={() => setManagedOrder(null)}
          saved={() => {
            setManagedOrder(null);
            void load();
          }}
        />
      )}
      {pricing && (
        <AdminPricing
          eventId={pricing.id}
          title={pricing.title}
          close={() => setPricing(null)}
          saved={() => {
            setPricing(null);
            void load();
          }}
        />
      )}
      {edit && (
        <EventEditor
          event={edit}
          close={() => setEdit(null)}
          saved={() => {
            setEdit(null);
            load();
          }}
        />
      )}
      {issue && data && (
        <IssueForm
          events={data.events}
          close={() => setIssue(false)}
          saved={() => {
            load();
          }}
        />
      )}
    </div>
  );
}
function Stats({ data }: { data: Overview }) {
  return (
    <div className="stats-grid">
      {[
        [
          Ticket,
          "Учтено гостей",
          data.stats.sold,
          "Ожидаем и уже приняли, без тестов",
        ],
        [
          CircleDollarSign,
          "Продажи",
          money(data.stats.revenue),
          "Оплаты, включая тесты; без учёта возвратов",
        ],
        [
          Users,
          "Прошли на входе",
          data.stats.checked,
          "Первый проход по билету",
        ],
      ].map(([Icon, title, value, sub]) => {
        const I = Icon as typeof Ticket;
        return (
          <article className="stat" key={title as string}>
            <span>
              {title as string}
              <I size={18} />
            </span>
            <strong>{value as string}</strong>
            <small>{sub as string}</small>
          </article>
        );
      })}
    </div>
  );
}
function eventFormValues(
  form: HTMLFormElement,
  heroImage: string,
  options: AdminEvent["ticket_options"],
): Record<string, unknown> {
  const fields = new FormData(form);
  const ticketOptions = options?.map((option) => {
    const surchargeField = `surcharge_${option.id}`;
    const labelField = `category_label_${option.id}`;
    const surcharge = Math.round(Number(fields.get(surchargeField)) * 100);
    const label = fields.get(labelField);
    fields.delete(surchargeField);
    fields.delete(labelField);
    return {
      ...option,
      label: typeof label === "string" ? label : option.label,
      surcharge,
    };
  });
  return {
    ...Object.fromEntries(fields),
    telegram_chat_id:
      String(fields.get("telegram_chat_id") ?? "").trim() || null,
    price: Math.round(Number(fields.get("price")) * 100),
    capacity: Number(fields.get("capacity")),
    age: fields.get("age") === "" ? -1 : Number(fields.get("age")),
    published: fields.has("published"),
    sales_open: fields.has("sales_open"),
    hero_image: heroImage,
    ...(ticketOptions?.length ? { ticket_options: ticketOptions } : {}),
  };
}
function EventEditor({
  event,
  close,
  saved,
}: {
  event: AdminEvent | "new";
  close: () => void;
  saved: () => void;
}) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const e = event === "new" ? undefined : event;
  const [layout, setLayout] = useState(e?.layout || "default");
  const gastrodvor = layout === "gastrodvor-new-year";
  const newGastrodvor = event === "new" && gastrodvor;
  const defaultPoster = gastrodvor ? gastrodvorPoster : standardPoster;
  const [heroImage, setHeroImage] = useState(e?.hero_image || defaultPoster);
  const emptyGastrodvorDraft =
    e?.layout === "gastrodvor-new-year" &&
    !e.published &&
    !e.sales_open &&
    !e.ticket_options?.length;
  const options =
    newGastrodvor || emptyGastrodvorDraft
      ? gastrodvorTicketOptions
      : e?.ticket_options;
  const [uploading, setUploading] = useState(false);
  const originalValues = useRef<Record<string, unknown> | null>(null);
  async function upload(file: File | undefined) {
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      setError("Изображение должно быть меньше 4 МБ");
      return;
    }
    setUploading(true);
    setError("");
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Не удалось прочитать файл"));
        reader.readAsDataURL(file);
      });
      const result = await api<{ url: string }>("/admin/media", {
        method: "POST",
        body: JSON.stringify({ data }),
      });
      setHeroImage(result.url);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
    }
  }
  async function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    setBusy(true);
    try {
      const values = eventFormValues(ev.currentTarget, heroImage, options);
      if (e) {
        const original = originalValues.current;
        if (!original) throw new Error("Откройте карточку события заново.");
        const changes = Object.fromEntries(
          Object.entries(values).filter(
            ([key, value]) =>
              JSON.stringify(original[key]) !== JSON.stringify(value),
          ),
        );
        if (Object.keys(changes).length) {
          await api(`/admin/events/${e.id}`, {
            method: "PATCH",
            body: JSON.stringify(changes),
          });
        }
      } else {
        await api("/admin/events", {
          method: "POST",
          body: JSON.stringify(values),
        });
      }
      saved();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <Modal
      title={e ? "Редактировать событие" : "Новое событие"}
      close={close}
      wide
    >
      <form
        ref={(form) => {
          if (form && e && !originalValues.current) {
            originalValues.current = eventFormValues(
              form,
              heroImage,
              e.ticket_options,
            );
          }
        }}
        onSubmit={submit}
      >
        <div className="image-editor">
          <img src={heroImage} alt="Фон мероприятия" />
          <div>
            <label>
              Афиша / фон
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={uploading}
                onChange={(e) => {
                  upload(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              <small>
                {uploading ? "Загружаем…" : "PNG, JPEG, WebP · до 4 МБ"}
              </small>
            </label>
            <button
              className="text-link"
              type="button"
              disabled={uploading}
              onClick={() => setHeroImage(defaultPoster)}
            >
              {gastrodvor
                ? "Вернуть афишу Гастродвора"
                : "Вернуть красную луну"}
            </button>
          </div>
        </div>
        <label>
          Название
          <input
            name="title"
            defaultValue={e?.title}
            required
            minLength={3}
            maxLength={100}
            placeholder="Название вашей особенной ночи"
          />
        </label>
        <label>
          Формат
          <input
            name="subtitle"
            defaultValue={e?.subtitle || "Костюмированный бал-вечеринка"}
            required
            maxLength={120}
          />
        </label>
        <div className="form-row">
          <label>
            Дата
            <input
              type="date"
              name="date"
              defaultValue={e?.date || "2026-10-31"}
              required
            />
          </label>
          <label>
            Время
            <input
              type="time"
              name="time"
              defaultValue={e?.time || "20:00"}
              required
            />
          </label>
        </div>
        <div className="form-row">
          <label>
            Площадка
            <input
              name="venue"
              defaultValue={e?.venue || "Гастродвор"}
              required
            />
          </label>
          <label>
            Адрес
            <input
              name="address"
              defaultValue={e?.address || "Крым, Ялта"}
              required
            />
          </label>
        </div>
        <div className="form-row triple">
          <label>
            {e?.price_tiers ? "Базовая цена, ₽" : "Цена, ₽"}
            <input
              key={`price-${newGastrodvor}`}
              type="number"
              name="price"
              min="1"
              max="1000000"
              step="0.01"
              defaultValue={
                e
                  ? (e.base_price ?? e.price) / 100
                  : newGastrodvor
                    ? 12000
                    : 5000
              }
              readOnly={Boolean(e?.price_tiers)}
              required
            />
          </label>
          <label>
            Лимит гостей
            <input
              key={`capacity-${newGastrodvor}`}
              type="number"
              name="capacity"
              min="1"
              max="100000"
              defaultValue={e?.capacity ?? (newGastrodvor ? undefined : 200)}
              readOnly={Boolean(e?.price_tiers)}
              required
            />
          </label>
          <label>
            Возраст, +
            <input
              type="number"
              name="age"
              min="0"
              max="21"
              defaultValue={e && e.age < 0 ? "" : (e?.age ?? "")}
              placeholder="Не указано"
            />
          </label>
        </div>
        {!!options?.length && (
          <fieldset>
            <legend>Варианты билетов</legend>
            <p className="small-text muted">
              Общий лимит мест для всех вариантов. Доплата прибавляется к
              текущей цене билета, в том числе по расписанию цен.
            </p>
            {options.map((option, index) => (
              <div
                key={option.id}
                className={gastrodvor ? "form-row" : undefined}
              >
                {gastrodvor && (
                  <label>
                    Название категории
                    <input
                      name={`category_label_${option.id}`}
                      defaultValue={option.label}
                      required
                      minLength={2}
                      maxLength={100}
                    />
                  </label>
                )}
                <label>
                  {option.label} · доплата, ₽
                  <input
                    name={`surcharge_${option.id}`}
                    type="number"
                    min="0"
                    max="1000000"
                    step="0.01"
                    defaultValue={option.surcharge / 100}
                    readOnly={index === 0}
                    required
                  />
                </label>
              </div>
            ))}
          </fieldset>
        )}
        <label>
          Описание
          <textarea
            name="description"
            defaultValue={e?.description}
            rows={3}
            maxLength={3000}
          />
        </label>
        <label>
          Дресс-код
          <input name="dresscode" defaultValue={e?.dresscode ?? ""} />
        </label>
        <div className="form-row">
          <label>
            Терминал СБП
            <select
              name="payment_account"
              defaultValue={e?.payment_account || "default"}
            >
              <option value="default">Гастро Двор · основной QRM</option>
              <option value="livadia">Ливадия · отдельный QRM</option>
            </select>
          </label>
          <label>
            Оформление страницы
            <select
              name="layout"
              value={layout}
              onChange={(ev) => {
                const next = ev.target.value as typeof layout;
                setLayout(next);
                if (event === "new") {
                  setHeroImage((current) =>
                    current !== defaultPoster
                      ? current
                      : next === "gastrodvor-new-year"
                        ? gastrodvorPoster
                        : standardPoster,
                  );
                }
              }}
            >
              <option value="default">Стандартное</option>
              <option value="odisseya">Одиссея · Ливадия</option>
              <option value="new-year">
                Богемные истории · Новый год в Ливадии
              </option>
              <option value="gastrodvor-new-year">
                Гранд-отель Гастродвор · Новый год
              </option>
            </select>
          </label>
        </div>
        <label>
          Телефон площадки
          <input
            name="contact_phone"
            type="tel"
            defaultValue={e?.contact_phone || ""}
            maxLength={26}
          />
        </label>
        <p className="muted small-text">
          Секретный ключ терминала хранится на сервере. Уже созданные платежи
          сохраняют свой терминал.
        </p>
        <label>
          Telegram-чат для заказов и оплат
          <input
            type="text"
            name="telegram_chat_id"
            defaultValue={e?.telegram_chat_id ?? ""}
            placeholder="Числовой ID чата"
            autoComplete="off"
            spellCheck={false}
            aria-describedby="event-telegram-chat-help"
            onInput={({ currentTarget }) => {
              const id = currentTarget.value.trim();
              const valid =
                /^-?[1-9]\d{0,15}$/.test(id) && Math.abs(Number(id)) < 2 ** 52;
              currentTarget.setCustomValidity(
                id && !valid
                  ? "Проверьте числовой ID чата. Для группы сохраните знак минус."
                  : "",
              );
            }}
          />
        </label>
        <p className="muted small-text" id="event-telegram-chat-help">
          Для личных уведомлений отправьте боту /start. Для группы добавьте бота
          и укажите ID группы со знаком минус. Оставьте поле пустым, чтобы
          использовать общий чат, если он настроен.
        </p>
        <div className="form-row">
          <label className="checkbox-label">
            <input
              key={`published-${newGastrodvor}`}
              type="checkbox"
              name="published"
              defaultChecked={e ? Boolean(e.published) : !newGastrodvor}
            />
            Опубликовать на сайте
          </label>
          <label className="checkbox-label">
            <input
              key={`sales-open-${newGastrodvor}`}
              type="checkbox"
              name="sales_open"
              defaultChecked={e ? Boolean(e.sales_open) : !newGastrodvor}
            />
            Открыть продажи
          </label>
        </div>
        <p className="muted small-text">
          {e?.price_tiers
            ? "Количество билетов и цены меняются кнопкой «Билеты и цены» в карточке мероприятия. Уже оформленные заказы сохраняют стоимость."
            : "Изменение цены применяется только к новым заказам."}
        </p>
        {e?.price_tiers && <PriceSchedule tiers={e.price_tiers} />}
        <ErrorNotice text={error} />
        <button className="button primary full" disabled={busy || uploading}>
          {busy || uploading ? <Spinner /> : <Check size={18} />}Сохранить
          событие
        </button>
      </form>
    </Modal>
  );
}
function IssueForm({
  events,
  close,
  saved,
}: {
  events: EventData[];
  close: () => void;
  saved: () => void;
}) {
  const [method, setMethod] = useState("invite"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [url, setUrl] = useState("");
  const key = useRef(crypto.randomUUID());
  const [eventId, setEventId] = useState(events[0]?.id || "");
  const [quantity, setQuantity] = useState(1);
  const [ticketOption, setTicketOption] = useState("");
  const selectedEvent = events.find((event) => event.id === eventId);
  const selectedOption =
    ticketOption || selectedEvent?.ticket_options?.[0]?.id || "";
  const { quote, quoteError, refreshQuote } = usePriceQuote(
    eventId,
    quantity,
    "",
    selectedOption,
  );
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || (method === "cash" && !quote)) return;
    setBusy(true);
    setError("");
    const f = new FormData(e.currentTarget);
    try {
      const result = await api<{ url: string }>("/admin/issue", {
        method: "POST",
        headers: { "Idempotency-Key": key.current },
        body: JSON.stringify({
          ...Object.fromEntries(f),
          quantity: Number(f.get("quantity")),
          method,
          ...(method === "cash" ? { expected_total: quote!.total } : {}),
          cash_received: f.get("cash_received") === "on",
        }),
      });
      setUrl(result.url);
      saved();
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError && e.code === "PRICE_CHANGED") refreshQuote();
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={url ? "Билеты выпущены" : "Пригласить в ночь"} close={close}>
      {url ? (
        <div className="issue-success">
          <div className="success-icon">
            <Check />
          </div>
          <p>У каждого гостя — свой QR-код.</p>
          <a
            className="button primary full"
            href={url}
            target="_blank"
            rel="noreferrer"
          >
            Открыть билеты
            <ArrowUpRight size={18} />
          </a>
          <button className="button secondary full" onClick={close}>
            Готово
          </button>
        </div>
      ) : (
        <form onSubmit={submit}>
          <div className="segmented">
            <button
              type="button"
              className={method === "invite" ? "active" : ""}
              onClick={() => setMethod("invite")}
            >
              <Gift size={17} />
              Приглашение
            </button>
            <button
              type="button"
              className={method === "cash" ? "active" : ""}
              onClick={() => setMethod("cash")}
            >
              <Banknote size={17} />
              Наличные
            </button>
          </div>
          <label>
            Мероприятие
            <select
              name="event_id"
              value={eventId}
              disabled={busy}
              onChange={(e) => {
                setEventId(e.target.value);
                setTicketOption("");
              }}
            >
              {events.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.title} · {money(e.price)}
                </option>
              ))}
            </select>
          </label>
          <GuestFields />
          {selectedEvent && (
            <TicketOptions
              event={selectedEvent}
              value={selectedOption}
              onChange={setTicketOption}
              disabled={busy}
            />
          )}
          <label>
            Количество
            <input
              name="quantity"
              type="number"
              min="1"
              max="10"
              value={quantity}
              disabled={busy}
              onChange={(e) =>
                setQuantity(
                  Math.min(10, Math.max(1, Number(e.target.value) || 1)),
                )
              }
              required
            />
          </label>
          {method === "cash" && (
            <>
              <PriceBreakdown quote={quote} />
              {quote && (
                <div className="checkout-total">
                  <span>К получению</span>
                  <strong>{money(quote.total)}</strong>
                </div>
              )}
              <ErrorNotice text={quoteError || ""} />
              {quoteError && (
                <button
                  className="text-link"
                  type="button"
                  onClick={refreshQuote}
                >
                  Обновить стоимость
                </button>
              )}
            </>
          )}
          {method === "cash" ? (
            <label className="checkbox-label">
              <input name="cash_received" type="checkbox" required />
              Подтверждаю получение наличных за все билеты
            </label>
          ) : (
            <p className="demo-note">
              Бесплатные билеты. Учитываются в лимите гостей.
            </p>
          )}
          <ErrorNotice text={error} />
          <button
            className="button primary full"
            disabled={busy || (method === "cash" && !quote)}
          >
            {busy ? <Spinner /> : <Ticket size={18} />}Выпустить билеты
          </button>
        </form>
      )}
    </Modal>
  );
}
type EntryResult = {
  ticket_label?: string;
  accepted: boolean;
  name: string;
  ordinal: number;
  used_at: string;
  mode: string;
  admitted?: number;
  ordinals?: number[];
  replayed?: boolean;
  group: { issued: number; checked: number; remaining: number };
};
type EntrySelection = Omit<EntryResult, "accepted"> & {
  code: string;
  phone: string;
};
function Checkin({
  events,
  onChecked,
  wristbands = false,
}: {
  events: EventData[];
  onChecked: () => void;
  wristbands?: boolean;
}) {
  const endpoint = wristbands ? "/wristbands" : "/checkin";
  const [event, setEvent] = useState(events[0]?.id || ""),
    [summary, setSummary] = useState<{
      issued: number;
      checked: number;
      remaining: number;
      updated_at: string;
    }>(),
    [summaryStale, setSummaryStale] = useState(false),
    [summaryRevision, setSummaryRevision] = useState(0),
    [entryMode, setEntryMode] = useState<"qr" | "search">("qr"),
    [selection, setSelection] = useState<EntrySelection>(),
    [quantity, setQuantity] = useState(1),
    [code, setCode] = useState(""),
    [camera, setCamera] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [result, setResult] = useState<EntryResult>();
  const groupRequest = useRef<
    { id: string; code: string; quantity: number; checked: number } | undefined
  >(undefined);
  const video = useRef<HTMLVideoElement>(null),
    stop = useRef<() => void>(() => {}),
    inFlight = useRef(false),
    scanFn = useRef<(v: string) => Promise<void>>(async () => {});
  const scannerPanel = useRef<HTMLElement>(null);
  const resultPanel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!event) return;
    let cancelled = false,
      refreshing = false;
    async function refresh() {
      if (refreshing || document.hidden) return;
      refreshing = true;
      try {
        const next = await api<NonNullable<typeof summary>>(
          endpoint + "/summary?event_id=" + encodeURIComponent(event),
        );
        if (!cancelled) {
          setSummary(next);
          setSummaryStale(false);
        }
      } catch {
        if (!cancelled) setSummaryStale(true);
      } finally {
        refreshing = false;
      }
    }
    void refresh();
    const interval = setInterval(refresh, 10000);
    const markOffline = () => setSummaryStale(true);
    window.addEventListener("online", refresh);
    window.addEventListener("offline", markOffline);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      cancelled = true;
      clearInterval(interval);
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", markOffline);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [event, summaryRevision, endpoint]);
  useEffect(() => {
    if (!matchMedia("(max-width:800px)").matches) return;
    const target =
      result || selection
        ? resultPanel.current
        : camera
          ? scannerPanel.current
          : null;
    target?.scrollIntoView({
      block: "center",
      behavior: matchMedia("(prefers-reduced-motion:reduce)").matches
        ? "instant"
        : "smooth",
    });
  }, [result, selection, camera]);
  async function scan(value: string, manual = false) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setResult(undefined);
    setSelection(undefined);
    stop.current();
    setCamera(false);
    try {
      const preview = await api<EntrySelection>(endpoint + "/preview", {
        method: "POST",
        body: JSON.stringify({ event_id: event, code: value }),
      });
      if (wristbands || preview.group.issued > 1 || manual) {
        setSelection(preview);
        setQuantity(1);
        groupRequest.current = undefined;
        return;
      }
      const r = await api<EntryResult>("/checkin", {
        method: "POST",
        body: JSON.stringify({ event_id: event, code: value }),
      });
      setResult(r);
      setSummaryRevision((v) => v + 1);
      onChecked();
    } catch (e) {
      setResult(undefined);
      setError((e as Error).message);
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  }
  async function admitGroup() {
    if (!selection || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    const previous = groupRequest.current;
    if (
      !previous ||
      previous.code !== selection.code ||
      previous.quantity !== quantity ||
      previous.checked !== selection.group.checked
    )
      groupRequest.current = {
        id: crypto.randomUUID(),
        code: selection.code,
        quantity,
        checked: selection.group.checked,
      };
    try {
      const r = await api<EntryResult>(endpoint + "/group", {
        method: "POST",
        body: JSON.stringify({
          event_id: event,
          code: selection.code,
          quantity,
          expected_checked: selection.group.checked,
          request_id: groupRequest.current!.id,
        }),
      });
      setSelection(undefined);
      setResult(r);
      setSummaryRevision((v) => v + 1);
      onChecked();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  }
  scanFn.current = scan;
  useEffect(() => {
    if (!camera) return;
    let cancelled = false;
    let control: { stop: () => void } | undefined;
    (async () => {
      try {
        if (!window.isSecureContext)
          throw new Error("Камера работает только по HTTPS или на localhost");
        const { BrowserQRCodeReader } = await import("@zxing/browser");
        const reader = new BrowserQRCodeReader();
        control = await reader.decodeFromConstraints(
          { video: { facingMode: "environment" } },
          video.current!,
          (r) => {
            if (r && !cancelled) scanFn.current(r.getText());
          },
        );
        if (cancelled) control.stop();
        else stop.current = () => control?.stop();
      } catch (e) {
        if (!cancelled) {
          setError(
            (e as Error).message ===
              "Камера работает только по HTTPS или на localhost"
              ? (e as Error).message
              : "Не удалось открыть камеру. Разрешите доступ или введите код вручную.",
          );
          setCamera(false);
        }
      }
    })();
    return () => {
      cancelled = true;
      control?.stop();
    };
  }, [camera]);
  return (
    <div className="checkin-layout">
      <section className="scanner-card" ref={scannerPanel}>
        <label>
          Проверяем билеты на
          <select
            value={event}
            disabled={busy}
            onChange={(e) => {
              stop.current();
              setCamera(false);
              setEvent(e.target.value);
              setSummary(undefined);
              setSummaryStale(false);
              setResult(undefined);
              setSelection(undefined);
              setError("");
            }}
          >
            {events.map((e) => (
              <option key={e.id} value={e.id}>
                {e.title} · {dateLabel(e.date)}
              </option>
            ))}
          </select>
        </label>
        <div
          className="attendance-summary"
          aria-label={wristbands ? "Статистика браслетов" : "Статистика входа"}
        >
          {[
            ["Выпущено", summary?.issued],
            [wristbands ? "Браслетов выдано" : "Прошли", summary?.checked],
            [
              wristbands ? "Осталось выдать" : "Ещё не пришли",
              summary?.remaining,
            ],
          ].map(([label, count]) => (
            <div key={String(label)}>
              <strong>{count ?? "—"}</strong>
              <span>{label}</span>
            </div>
          ))}
        </div>
        <p className="small-text muted">
          {summaryStale
            ? "Нет связи с сервером. Счётчики могут быть устаревшими; дождитесь подтверждения операции."
            : summary
              ? `Обновлено ${new Date(summary.updated_at).toLocaleTimeString("ru-RU")}. ${wristbands ? "Браслеты по действующим заказам. Учёт отдельно от входа." : "Учёт первых входов, без выходов."}`
              : "Загружаем статистику…"}
        </p>
        <div className="entry-mode" aria-label="Способ поиска билета">
          <button
            type="button"
            aria-pressed={entryMode === "qr"}
            disabled={busy}
            onClick={() => setEntryMode("qr")}
          >
            <ScanLine size={17} />
            Сканировать QR
          </button>
          <button
            type="button"
            aria-pressed={entryMode === "search"}
            disabled={busy}
            onClick={() => {
              stop.current();
              setCamera(false);
              setEntryMode("search");
            }}
          >
            <Search size={17} />
            Найти гостя
          </button>
        </div>
        {entryMode === "search" ? (
          <GuestSearch
            wristbands={wristbands}
            key={event}
            eventId={event}
            revision={summaryRevision}
            busy={busy}
            onSelect={(value) => {
              void scan(value, true);
            }}
          />
        ) : (
          <>
            <div className={"camera-stage " + (camera ? "camera-live" : "")}>
              {camera ? (
                <>
                  <video ref={video} playsInline muted />
                  <div className="scan-frame" />
                  <button
                    className="camera-stop icon-button"
                    onClick={() => setCamera(false)}
                    aria-label="Закрыть камеру"
                  >
                    <X />
                  </button>
                </>
              ) : (
                <>
                  <ScanLine size={72} strokeWidth={1} />
                  <h3>Наведите камеру на билет</h3>
                  <p>Подойдёт камера телефона или ноутбука</p>
                  <button
                    className="button primary"
                    disabled={!event || busy}
                    onClick={() => {
                      setCamera(true);
                      setResult(undefined);
                      setSelection(undefined);
                      setError("");
                    }}
                  >
                    <Camera size={18} />
                    Открыть камеру
                  </button>
                </>
              )}
            </div>
            <div className="manual-divider">или введите код вручную</div>
            <form
              className="manual-scan"
              onSubmit={(e) => {
                e.preventDefault();
                scan(code);
              }}
            >
              <input
                aria-label="Код или ссылка билета"
                placeholder="Ссылка или полный код билета"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
              />
              <button
                aria-label="Проверить билет"
                className="button secondary"
                disabled={busy || !event}
              >
                {busy ? <Spinner /> : <ArrowUpRight size={19} />}
                <span>Проверить</span>
              </button>
            </form>
          </>
        )}
        <ErrorNotice text={error} />
      </section>
      <div className="checkin-side" ref={resultPanel} aria-live="polite">
        {selection ? (
          <div className="entry-selection">
            <span className="micro">
              Заказ на {selection.group.issued} гостей
            </span>
            <h2>{selection.name}</h2>
            {selection.ticket_label && <p>{selection.ticket_label}</p>}
            <p>{selection.phone}</p>
            <p>
              {wristbands ? "Браслетов выдано" : "Вошли"}{" "}
              {selection.group.checked} из {selection.group.issued}. Осталось{" "}
              {selection.group.remaining}.
            </p>
            {selection.group.remaining > 0 ? (
              <>
                <label htmlFor="entry-quantity">
                  {wristbands
                    ? "Сколько браслетов выдаёте сейчас?"
                    : "Сколько гостей заходит сейчас?"}
                </label>
                <select
                  id="entry-quantity"
                  value={quantity}
                  disabled={busy}
                  onChange={(e) => setQuantity(Number(e.target.value))}
                >
                  {Array.from({ length: selection.group.remaining }, (_, i) => (
                    <option key={i + 1} value={i + 1}>
                      {i + 1}
                    </option>
                  ))}
                </select>
                <p className="small-text muted">
                  После подтверждения: {selection.group.checked + quantity} из{" "}
                  {selection.group.issued}.
                </p>
                <button
                  className="button primary full"
                  disabled={busy}
                  onClick={() => {
                    void admitGroup();
                  }}
                >
                  {busy ? <Spinner /> : <Check size={18} />}
                  {wristbands
                    ? "Подтвердить выдачу"
                    : "Подтвердить проход"} · {quantity}
                </button>
              </>
            ) : (
              <h3>
                {wristbands ? "Все браслеты выданы" : "Все гости уже прошли"}
              </h3>
            )}
            <ErrorNotice text={error} />
            <button
              className="button secondary full"
              disabled={busy}
              onClick={() => {
                void scan(selection.code, true);
              }}
            >
              Обновить данные заказа
            </button>
            <button
              className="text-button"
              disabled={busy}
              onClick={() => {
                setSelection(undefined);
                setError("");
                scannerPanel.current?.scrollIntoView({ block: "start" });
              }}
            >
              {entryMode === "search" ? "К поиску гостей" : "К сканеру"}
            </button>
          </div>
        ) : result ? (
          <div
            className={
              "scan-result " + (result.accepted ? "accepted" : "rejected")
            }
          >
            <div>{result.accepted ? <Check size={36} /> : <X size={36} />}</div>
            <span className="micro">
              {result.mode !== "live" ? "ТЕСТОВЫЙ БИЛЕТ" : "РЕЗУЛЬТАТ ПРОВЕРКИ"}
            </span>
            <h2>
              {result.accepted
                ? wristbands
                  ? "Выдача сохранена"
                  : "Добро пожаловать!"
                : "Уже использован"}
            </h2>
            <h3>{result.name}</h3>
            {result.ticket_label && <p>{result.ticket_label}</p>}
            <p>
              {result.admitted
                ? wristbands
                  ? `Выдано браслетов: ${result.admitted}. Проход не отмечен.`
                  : `Отмечен проход: ${result.admitted}. Билеты № ${result.ordinals?.join(", ")}`
                : `Билет № ${result.ordinal}`}
            </p>
            {result.replayed && (
              <p>
                {wristbands
                  ? "Эта выдача уже сохранена. Повторно браслеты не добавлены."
                  : "Этот проход уже был сохранён. Повторно гости не добавлены."}
              </p>
            )}
            {result.group && (
              <p>
                {wristbands ? "По заказу выдано браслетов" : "По заказу вошли"}{" "}
                {result.group.checked} из {result.group.issued}.
                {wristbands ? " Осталось выдать" : " Ещё не пришли"}:{" "}
                {result.group.remaining}.
              </p>
            )}
            <p>
              {wristbands
                ? "Выдача подтверждена"
                : result.accepted
                  ? "Проход подтверждён"
                  : "Первый проход"}{" "}
              в {new Date(result.used_at).toLocaleTimeString("ru-RU")}
            </p>
            <button
              className="button secondary full"
              onClick={() => {
                setResult(undefined);
                setCode("");
                if (entryMode === "qr") setCamera(true);
                else scannerPanel.current?.scrollIntoView({ block: "start" });
              }}
            >
              Следующий гость
              <ArrowUpRight size={17} />
            </button>
          </div>
        ) : (
          <div className="scan-empty">
            <div className="circle-symbol">
              <Ticket size={25} />
            </div>
            <h3>{busy ? "Проверяем билет…" : "Готовы встречать гостей"}</h3>
            <p>
              {busy
                ? "Ожидаем подтверждение сервера. Не повторяйте операцию до получения результата."
                : wristbands
                  ? "Здесь появится имя гостя и количество браслетов, которые ещё можно выдать."
                  : "Здесь появится результат проверки: имя гостя и разрешение на проход."}
            </p>
            <div className="scan-legend">
              <span>
                <i className="green-dot" />
                Билет действителен
              </span>
              <span>
                <i className="red-dot" />
                Повторный или неверный билет
              </span>
            </div>
          </div>
        )}
        <p className="small-text muted scan-tip">
          {wristbands
            ? "Для выдачи нужен интернет. Подтверждайте только фактически переданные браслеты. Повторный QR покажет оставшееся количество."
            : "Для проверки нужен интернет. Телефон не сохраняет решения офлайн — это защищает от повторного прохода через разные входы."}
        </p>
      </div>
    </div>
  );
}
