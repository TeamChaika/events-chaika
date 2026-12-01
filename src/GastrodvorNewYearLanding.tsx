import { useEffect, useState, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowUpRight,
  CalendarDays,
  KeyRound,
  MapPin,
  Phone,
  Ticket,
} from "lucide-react";
import { LegalLinks } from "./Legal";
import { gastrodvorMenus } from "./gastrodvor-new-year-menu";
import { ticketStatus } from "./public-events";
import { money, type EventData } from "./types";
import "./gastrodvor-new-year.css";

const assets = "/assets/gastrodvor-new-year/";
const menuTabs = [
  { id: "adult", label: "Новогоднее меню" },
  { id: "drinks", label: "Напитки" },
  { id: "child", label: "Детское меню" },
] as const;

const ticketCategories = [
  {
    id: "basic",
    description: "Новогоднее меню и базовый пакет напитков.",
  },
  {
    id: "premium",
    description: "Новогоднее меню и премиальный пакет напитков.",
  },
  {
    id: "child",
    description: "Детское меню и специальная программа.",
  },
  {
    id: "teen",
    description: "Взрослое меню и безалкогольные напитки.",
  },
] as const;

const saleMessages = {
  started: "Продажа билетов завершена.",
  unavailable: "Билеты закончились.",
  closed: "Продажи пока закрыты.",
  open: "Онлайн-продажа временно недоступна.",
};

const longDate = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

export function GastrodvorNewYearLanding({
  event,
  canBuy,
  preview,
  onBuy,
  children,
}: {
  event: EventData;
  canBuy: boolean;
  preview: boolean;
  onBuy: (option: string) => void;
  children?: ReactNode;
}) {
  const [selectedMenu, setSelectedMenu] =
    useState<(typeof menuTabs)[number]["id"]>("adult");
  const menu = gastrodvorMenus[selectedMenu];
  const tickets = ticketCategories.flatMap((category) => {
    const option = event.ticket_options?.find(({ id }) => id === category.id);
    return option ? [{ ...option, description: category.description }] : [];
  });
  const ticketsAvailable = canBuy && tickets.length > 0;
  const saleMessage = tickets.length
    ? saleMessages[ticketStatus(event, Date.now())]
    : "Билеты пока не поступили в продажу.";
  const start = new Date(`${event.date}T12:00:00Z`);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  const date = `${longDate.format(start).replace(/\sг\.$/, "")} — ${longDate.format(end).replace(/\sг\.$/, "")}`;
  const phone = event.contact_phone;
  const poster = event.hero_image || assets + "poster.webp";
  const phoneUrl = phone ? `tel:${phone.replace(/[^+\d]/g, "")}` : "";
  const titleParts = /^Гранд-отель Гастродвор(?:\.\s*(.+))?$/i.exec(
    event.title,
  );
  const program = [
    {
      time: event.time,
      title: "Заселение в Гранд-отель",
      description:
        "На ресепшене вас встретит команда Гастродвора. Получите карточку постояльца с индивидуальным номером. В новогодней почте можно оставить благодарность уходящему году, записать или нарисовать желание.",
    },
    {
      time: "До 22:40",
      title: "Тайна новогоднего ключа",
      description:
        "Для детей и родителей подготовили загадки и совместные задания. Затем появится Дед Мороз с поздравлениями и подарками. Будет время для семейных фотографий.",
    },
    {
      time: "До полуночи",
      title: "Музыкальная гостиная",
      description:
        "Живая музыка, выступления приглашённых артистов, музыкальные игры с залом и первые розыгрыши «Ключи от счастья». Арт-директор проведёт вечер, а управляющий Гастродвора сыграет метрдотеля. Состав артистов уточняется.",
    },
    {
      time: "После полуночи",
      title: "Парадный вход в 2027",
      description:
        "Парадные двери откроются, и гости пройдут в Новый год семьями и компаниями. После полуночи — главный розыгрыш по номерам на карточках постояльцев.",
    },
    {
      time: "До 03:00",
      title: "Танцы до трёх утра",
      description:
        "DJ-сеты, знакомая музыка для разных поколений и время пообщаться.",
    },
  ];

  useEffect(() => {
    const oldTitle = document.title;
    const theme = document.querySelector('meta[name="theme-color"]');
    const oldTheme = theme?.getAttribute("content");
    document.title = event.title;
    theme?.setAttribute("content", "#311325");
    return () => {
      document.title = oldTitle;
      if (oldTheme) theme?.setAttribute("content", oldTheme);
    };
  }, [event.title]);

  return (
    <div className="gny-page" id="gny-top">
      <a className="gny-skip" href="#gny-main">
        К содержанию
      </a>
      {preview && (
        <p className="gny-preview">Предпросмотр · Оплата в тестовом режиме</p>
      )}
      <header className="gny-header gny-wrap">
        <a className="gny-brand" href="#gny-top">
          <KeyRound size={23} strokeWidth={1.45} aria-hidden="true" />
          Гастродвор
        </a>
        <nav className="gny-nav" aria-label="На странице">
          <a href="#gny-program">Программа</a>
          <a href="#gny-menu">Меню</a>
          <a href="#gny-location">Адрес</a>
        </nav>
        <a className="gny-header-action" href="#gny-tickets">
          <Ticket size={17} aria-hidden="true" />
          Билеты
        </a>
      </header>

      <main id="gny-main" tabIndex={-1}>
        <section className="gny-hero gny-wrap" aria-labelledby="gny-title">
          <div className="gny-hero-copy">
            <p className="gny-hero-kicker">Новогодняя ночь в Ялте</p>
            <h1 id="gny-title">
              {titleParts ? (
                <>
                  <span className="gny-title-prefix">Гранд-отель</span>{" "}
                  <span className="gny-title-name">Гастродвор</span>{" "}
                  <span className="gny-title-subtitle">
                    {titleParts[1] || "365 ключей от счастья"}
                  </span>
                </>
              ) : (
                event.title
              )}
            </h1>
            <p className="gny-hero-description">
              Семейный Новый год с праздничным фуршетом, живой музыкой и
              танцами.
            </p>
            <div className="gny-hero-facts">
              <CalendarDays size={20} strokeWidth={1.5} aria-hidden="true" />
              <div>
                <strong>{date}</strong>
                <span>Сбор гостей в {event.time} · Праздник до 03:00</span>
              </div>
            </div>
            <div className="gny-hero-actions">
              <a className="gny-button" href="#gny-tickets">
                {ticketsAvailable ? "Купить билеты" : "Смотреть билеты"}
                <Ticket size={19} aria-hidden="true" />
              </a>
              <a className="gny-text-link" href="#gny-program">
                Программа <ArrowDown size={16} aria-hidden="true" />
              </a>
            </div>
          </div>
          <figure className="gny-hero-art">
            <img
              alt={`Афиша мероприятия «${event.title}»`}
              src={poster}
              fetchPriority="high"
            />
            <figcaption>
              <a href={poster} target="_blank" rel="noreferrer">
                Открыть афишу <ArrowUpRight size={15} aria-hidden="true" />
              </a>
            </figcaption>
          </figure>
        </section>

        <section
          id="gny-program"
          className="gny-program"
          aria-labelledby="gny-program-title"
        >
          <div className="gny-wrap gny-program-grid">
            <div className="gny-section-intro">
              <div className="gny-key-mark" aria-hidden="true">
                <KeyRound size={29} strokeWidth={1.35} />
              </div>
              <h2 id="gny-program-title">Программа ночи</h2>
              <p>
                Гости становятся постояльцами Гранд-отеля. В течение вечера
                музыкальная гостиная превратится в большую танцевальную
                вечеринку.
              </p>
              <p>
                Участие в заданиях и «Парадном входе» добровольное. Чтобы
                участвовать в розыгрышах, достаточно карточки постояльца.
              </p>
            </div>
            <ol className="gny-program-times">
              {program.map((stop) => (
                <li key={stop.title}>
                  <span className="gny-time">{stop.time}</span>
                  <div>
                    <h3>{stop.title}</h3>
                    <p>{stop.description}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section
          id="gny-menu"
          className="gny-menu"
          aria-labelledby="gny-menu-title"
        >
          <div className="gny-wrap">
            <div className="gny-menu-heading">
              <h2 id="gny-menu-title">Праздничное меню</h2>
              <p>Новогодний фуршет, детское меню и два пакета напитков.</p>
            </div>
            <div
              className="gny-menu-tabs"
              role="group"
              aria-label="Варианты новогоднего меню"
            >
              {menuTabs.map(({ id, label }) => (
                <button
                  type="button"
                  key={id}
                  aria-pressed={selectedMenu === id}
                  aria-controls="gny-menu-panel"
                  onClick={() => setSelectedMenu(id)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="gny-menu-panel" id="gny-menu-panel">
              <div className="gny-menu-courses" aria-label={menu.title}>
                {menu.sections.map((section) => (
                  <section key={section.title}>
                    <h3>{section.title}</h3>
                    {section.note && <p>{section.note}</p>}
                    <ul>
                      {section.dishes.map((dish) => (
                        <li key={dish.name}>
                          <span>{dish.name}</span>
                          {dish.weight && <small>{dish.weight}</small>}
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
                {menu.note && <p className="gny-menu-note">{menu.note}</p>}
              </div>
              <figure className="gny-menu-art">
                <a href={assets + menu.image} target="_blank" rel="noreferrer">
                  <img
                    src={assets + menu.image}
                    alt=""
                    width={941}
                    height={1671}
                    loading="lazy"
                    decoding="async"
                  />
                  <span>
                    Увеличить изображение меню
                    <ArrowUpRight size={16} aria-hidden="true" />
                  </span>
                </a>
              </figure>
            </div>
          </div>
        </section>

        <section
          id="gny-tickets"
          className="gny-tickets"
          aria-labelledby="gny-tickets-title"
        >
          <div className="gny-wrap">
            <div className="gny-tickets-heading">
              <h2 id="gny-tickets-title">Билеты на Новый год</h2>
              {ticketsAvailable && (
                <p>В одном заказе можно оплатить билеты разных категорий.</p>
              )}
            </div>
            {!ticketsAvailable && (
              <p className="gny-sale-status">{saleMessage}</p>
            )}
            <div className="gny-ticket-grid">
              {tickets.map((ticket) => (
                <article className="gny-ticket" key={ticket.id}>
                  <div className="gny-ticket-copy">
                    <h3>{ticket.label}</h3>
                    <p>{ticket.description}</p>
                  </div>
                  <div className="gny-ticket-price">
                    <strong>{money(event.price + ticket.surcharge)}</strong>
                    <span>за гостя</span>
                  </div>
                  {ticketsAvailable && (
                    <button
                      type="button"
                      className="gny-ticket-button"
                      aria-label={`Выбрать билет «${ticket.label}»`}
                      onClick={() => onBuy(ticket.id)}
                    >
                      Выбрать билет <Ticket size={16} aria-hidden="true" />
                    </button>
                  )}
                </article>
              ))}
            </div>
            {phone && (
              <p className="gny-ticket-help">
                По вопросам о билетах <a href={phoneUrl}>{phone}</a>
              </p>
            )}
          </div>
        </section>

        <section
          id="gny-location"
          className="gny-location"
          aria-labelledby="gny-location-title"
        >
          <div className="gny-wrap gny-location-grid">
            <div>
              <h2 id="gny-location-title">Встречаемся в Гастродворе</h2>
              <p>
                {date} · Сбор гостей в {event.time}
              </p>
            </div>
            <div className="gny-location-links">
              <a
                href={`https://yandex.ru/maps/?text=${encodeURIComponent(event.address)}`}
                target="_blank"
                rel="noreferrer"
              >
                <MapPin size={20} strokeWidth={1.5} aria-hidden="true" />
                {event.address}
                <ArrowUpRight size={16} aria-hidden="true" />
              </a>
              {phone && (
                <a href={phoneUrl}>
                  <Phone size={18} strokeWidth={1.5} aria-hidden="true" />
                  {phone}
                </a>
              )}
            </div>
          </div>
        </section>
      </main>
      <footer className="gny-footer">
        <div className="gny-wrap">
          <LegalLinks marketing={false} />
        </div>
      </footer>
      {children}
    </div>
  );
}

export default GastrodvorNewYearLanding;
