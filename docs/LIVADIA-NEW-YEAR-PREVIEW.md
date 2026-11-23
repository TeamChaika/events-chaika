# Богемные истории — новогодняя ночь в Ливадии

Страница: `/e/livadiya-novogodnyaya-noch`. Оформление подключается для события с `layout: "new-year"`. Название, дата, время, контакты и цены поступают из настроек события. Программа и оба меню — из материалов организаторов.

## Покупка взрослых и детских билетов

В общей форме покупки доступны отдельные счётчики категорий и одна оплата. Всего можно выбрать до 10 билетов в пределах свободных мест события. Категория, выбранная на странице, заранее добавляется в заказ.

Клиент передаёт `ticket_items: [{ ticket_option, quantity }]` и общее `quantity`. Сервер проверяет категории и количество, рассчитывает общие ценовые ступени, расписание и доплаты, затем применяет промокод. Категории обрабатываются в порядке настроек события, включая распределение скидки с лимитом по билетам. Лимит по заказам расходуется один раз на совместный заказ.

Состав и цены фиксируются в строках `price_breakdown`, которые используются для платежа и сохраняются при дальнейших изменениях события. `ticket_label` содержит состав заказа для покупателя, сотрудников и уведомлений. Если терминал требует номенклатуру, в QRM передаются отдельные строки с названием каждой категории. QR на весь заказ и частичный проход сохраняют прежнее поведение.

Старый формат `ticket_option` + `quantity` продолжает работать. Форма ручной выдачи сотрудником пока использует одну категорию; смешанный payload отклоняется явно. Новых колонок или миграций базы для совместной покупки не требуется.

Возрастная граница детского билета пока не объявлена: организатор уточнит её отдельно.

## Проверки

API-тесты проверяют единый заказ, замороженные цены и состав, идемпотентный повтор, отклонение неверных категорий/количеств и изменённой суммы, общую вместимость, промокоды по заказам и билетам, категории в сканере. Проверка QRM использует локальный mock и подтверждает один запрос платежа с точной суммой и отдельной номенклатурой. Проверка интерфейса не создаёт боевых заказов.

## Иллюстрации

Сделаны встроенным Imagegen по мотивам предоставленной пользователем афиши. Для сайта PNG преобразованы в WebP; исходники не удалены.

Конечные файлы:

- `public/assets/livadia-new-year/theatre-hero.webp`
- `public/assets/livadia-new-year/theatre-hero-mobile.webp`
- `public/assets/livadia-new-year/adult-menu.jpg`: оригинал взрослого меню пользователя.
- `public/assets/livadia-new-year/child-menu.jpg`: оригинал детского меню пользователя.

Промпт desktop (reference: оригинал взрослого меню):

> Create a photorealistic editorial hero background for a luxurious Greek restaurant New Year's Eve theatre evening called Bohemian Stories. Use the attached poster as visual style reference only: ivory chiffon stage curtains, pale classical columns, champagne gold, black velvet gloves, pearl jewellery. NEW landscape 1536x1024 composition: on far left a black velvet gloved woman's hand emerging from parted ivory curtains holds an elegant champagne coupe; on far right a hand with ivory lace sleeve holds a long pearl necklace. Keep these hands and props mostly at the outer 20 percent of image. Broad luminous ivory empty negative space across the middle 60 percent for real HTML lettering, no lettering in image. Soft tactile draped silk and subtle warm theatrical lighting, beautiful premium fashion editorial photography, restrained gold reflections, realistic hands, fine fabric detail. No faces, no people in centre, no dark room, no orange cast, no confetti, no cigarette, no lettering whatsoever, no logos, no watermark, no frames. Bottom fades naturally into warm ivory fabric. This is a background asset, not a finished webpage or menu.

Промпт mobile (reference: сгенерированная desktop-иллюстрация):

> Recompose this exact elegant ivory theatre artwork as a PORTRAIT 1024x1536 mobile website background. Preserve soft cream/gold palette, realistic ivory curtains, classical columns, champagne in black velvet gloved hand on left, pearl necklace in ivory lace sleeve hand on right. Fit the hands and objects visibly inside the PORTRAIT frame: left glove and coupe at far left around 25% down from top, pearl hand at far right around 20% down from top with necklace hanging at right edge. They should be accent elements confined to outer 20% strips, not cross centre. Middle 65% of image must remain plain softly lit ivory cloth negative space for HTML title and date. Keep lower central part open for booking button. Graceful curved curtains in corners. NO TEXT or lettering, no logos, no cigarette, no watermark. A luxurious restrained bohemian Greek New Year's Eve theatrical atmosphere, not a room or faces. This must be a genuinely portrait composition, no montage, no borders.
